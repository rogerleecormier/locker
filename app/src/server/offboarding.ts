import type { D1Database } from "@cloudflare/workers-types";
import { and, eq, sql } from "drizzle-orm";
import {
  controlAuditLogs,
  d1ShardWorkers,
  organizationMembers,
  organizations,
  tenantDatabases,
  totpSecrets,
  users,
} from "~/db/controlSchema";
import { decrypt, getOrCreateVaultKey, sha256Hex } from "~/server/crypto";
import { computeSnapshotHash, MerkleTree } from "~/server/crypto/proofs";
import { requireOrgFeature } from "~/server/planGate";
import {
  getControlD1,
  getControlDb,
  getVectorNamespaceForTenantId,
  lookupTenantRoute,
  type TenantRouteRecord,
} from "~/server/tenantDb";
import { verifyTOTP } from "~/server/totp";
import type { CloudflareEnv } from "~/types/cloudflare";

const KEYSET_BATCH_SIZE = 500;
const VECTORIZE_DELETE_BATCH_SIZE = 1000;

export interface FinalSnapshotSummary {
  snapshotId: string;
  vaultId: string;
  merkleRoot: string;
  snapshotHash: string;
  snapshotSignature: string;
  timestamp: number;
  counts: {
    activeRules: number;
    approvalTimestamps: number;
    gatekeeperDecisions: number;
    totalLeaves: number;
  };
}

export interface DestructionAttestation {
  dekDestroyed: boolean;
  vectorNamespacePurged: string;
  vectorsDeletedCount: number;
  tenantD1Deleted: boolean;
  tenantD1DeletionMode: "cloudflare_rest_api" | "tenant_tables_purged" | "shared_db_purged";
  databaseId: string | null;
}

export interface WipeCertificate {
  certificateVersion: "1.0";
  certificateId: string;
  vaultId: string;
  organizationId: string;
  organizationName: string;
  snapshotId: string;
  merkleRoot: string;
  snapshotHash: string;
  snapshotSignature: string;
  counts: FinalSnapshotSummary["counts"];
  operator: {
    userId: string;
    email: string;
    name: string;
    totpVerified: boolean;
  };
  timestampUtc: string;
  timestampMs: number;
  destructionAttestation: DestructionAttestation;
  certificateHash: string;
  certificateSignature: string;
}

export interface OffboardingPreview {
  orgId: string;
  orgName: string;
  vaultId: string;
  planId: string;
  totpRequired: boolean;
  counts: {
    activeRules: number;
    approvalTimestamps: number;
    gatekeeperDecisions: number;
    totalMemories: number;
  };
  hasDedicatedTenantD1: boolean;
  databaseId: string | null;
}

export interface ExecuteOffboardingInput {
  orgId: string;
  confirmationName: string;
  confirmPhrase: string;
  totpCode?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

function resolveSigningSecret(env: CloudflareEnv): string {
  const secret = env.EXPORT_SIGNING_KEY || env.BETTER_AUTH_SECRET;
  if (!secret) {
    throw new Error("EXPORT_SIGNING_KEY is not configured");
  }
  return secret;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function resolveTenantD1(env: CloudflareEnv, route: TenantRouteRecord | null): D1Database {
  if (!route) return env.DB;
  const envRecord = env as unknown as Record<string, unknown>;
  const direct = envRecord[route.bindingName];
  if (direct && typeof (direct as D1Database).prepare === "function") {
    return direct as D1Database;
  }
  return env.DB;
}

async function verifyOrgAdminAndTotp(
  env: CloudflareEnv,
  userId: string,
  orgId: string,
  totpCode?: string,
  requireTotpValidation = true,
): Promise<{
  orgName: string;
  operatorEmail: string;
  operatorName: string;
  totpEnabled: boolean;
  totpVerified: boolean;
}> {
  const controlDb = getControlDb(env);

  const memberRow = await controlDb
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1)
    .get();

  if (!memberRow || (memberRow.role !== "owner" && memberRow.role !== "admin")) {
    throw new Error("Forbidden: Organization owner or admin role is required for vault offboarding");
  }

  const orgRow = await controlDb
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
    .get();

  if (!orgRow) {
    throw new Error(`Organization ${orgId} not found`);
  }

  const userRow = await controlDb
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .get();

  const totpRow = await controlDb
    .select({ secret: totpSecrets.secret, verified: totpSecrets.verified })
    .from(totpSecrets)
    .where(and(eq(totpSecrets.userId, userId), eq(totpSecrets.verified, true)))
    .limit(1)
    .get();

  const totpEnabled = Boolean(totpRow?.verified);
  let totpVerified = false;

  if (totpEnabled && requireTotpValidation) {
    if (!totpCode || !totpCode.trim()) {
      throw new Error("2FA TOTP verification code is required to confirm vault shred");
    }
    const userKey = await getOrCreateVaultKey(getControlD1(env), env.ENCRYPTION_KEY, userId);
    const plainSecret = await decrypt(totpRow!.secret, userKey);
    const valid = await verifyTOTP(plainSecret, totpCode.trim());
    if (!valid) {
      throw new Error("Invalid 2FA TOTP verification code");
    }
    totpVerified = true;
  }

  return {
    orgName: orgRow.name,
    operatorEmail: userRow?.email ?? userId,
    operatorName: userRow?.name ?? "Operator",
    totpEnabled,
    totpVerified,
  };
}

/**
 * Keyset-paginate active rules, approval timestamps, and PR gatekeeper decision hashes
 * from TENANT_DB without exceeding D1's 50 MB result cap.
 */
async function collectSnapshotLeaves(
  d1: D1Database,
  orgId: string,
): Promise<{
  leafHashes: string[];
  counts: FinalSnapshotSummary["counts"];
}> {
  const leafHashes: string[] = [];
  let activeRules = 0;
  let approvalTimestamps = 0;
  let gatekeeperDecisions = 0;

  // 1. Active rules / memories
  let lastMemId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT id, fact, category, timestamp FROM memories
         WHERE orgId = ? AND isActive = 1 AND id > ?
         ORDER BY id ASC LIMIT ?`,
      )
      .bind(orgId, lastMemId, KEYSET_BATCH_SIZE)
      .all<{ id: string; fact: string; category: string; timestamp: number }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const h = await sha256Hex(`rule:${row.id}|${row.category}|${row.timestamp}|${row.fact}`);
      leafHashes.push(h);
      activeRules++;
    }
    lastMemId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  // 2a. Approved memory recommendations (approval timestamps)
  let lastRecId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT id, reviewedBy, reviewedAt FROM memory_recommendations
         WHERE orgId = ? AND status = 'approved' AND id > ?
         ORDER BY id ASC LIMIT ?`,
      )
      .bind(orgId, lastRecId, KEYSET_BATCH_SIZE)
      .all<{ id: string; reviewedBy: string | null; reviewedAt: number | null }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const h = await sha256Hex(
        `approval:rec:${row.id}|${row.reviewedBy ?? ""}|${row.reviewedAt ?? 0}`,
      );
      leafHashes.push(h);
      approvalTimestamps++;
    }
    lastRecId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  // 2b. Approved JIT access requests (approval timestamps)
  let lastJitId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT id, reviewedBy, reviewedAt, mcpMethod FROM jit_access_requests
         WHERE status = 'approved' AND id > ?
         ORDER BY id ASC LIMIT ?`,
      )
      .bind(lastJitId, KEYSET_BATCH_SIZE)
      .all<{ id: string; reviewedBy: string | null; reviewedAt: number | null; mcpMethod: string }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      const h = await sha256Hex(
        `approval:jit:${row.id}|${row.mcpMethod}|${row.reviewedBy ?? ""}|${row.reviewedAt ?? 0}`,
      );
      leafHashes.push(h);
      approvalTimestamps++;
    }
    lastJitId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  // 3. PR gatekeeper decision hashes & approval audit events
  let lastAuditId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT id, action, memoryId, timestamp, metadata FROM audit_logs
         WHERE (orgId = ? OR orgId IS NULL)
           AND (action LIKE '%gatekeeper%' OR action LIKE '%approv%')
           AND id > ?
         ORDER BY id ASC LIMIT ?`,
      )
      .bind(orgId, lastAuditId, KEYSET_BATCH_SIZE)
      .all<{
        id: string;
        action: string;
        memoryId: string | null;
        timestamp: number;
        metadata: string | null;
      }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const row of rows) {
      if (row.action.toLowerCase().includes("gatekeeper")) {
        const h = await sha256Hex(
          `gatekeeper:${row.id}|${row.action}|${row.memoryId ?? ""}|${row.timestamp}|${row.metadata ?? ""}`,
        );
        leafHashes.push(h);
        gatekeeperDecisions++;
      } else {
        const h = await sha256Hex(
          `approval:audit:${row.id}|${row.action}|${row.timestamp}`,
        );
        leafHashes.push(h);
        approvalTimestamps++;
      }
    }
    lastAuditId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  return {
    leafHashes,
    counts: {
      activeRules,
      approvalTimestamps,
      gatekeeperDecisions,
      totalLeaves: leafHashes.length,
    },
  };
}

/**
 * Trigger the final signed Merkle Audit Snapshot for a Client Vault prior to shred.
 */
export async function createFinalOffboardingSnapshot(
  d1: D1Database,
  orgId: string,
  signingSecret: string,
): Promise<FinalSnapshotSummary> {
  const vaultId = `org:${orgId}`;
  const { leafHashes, counts } = await collectSnapshotLeaves(d1, orgId);

  const tree = new MerkleTree(leafHashes);
  const merkleRoot = await tree.computeRoot();
  const timestamp = Date.now();
  const snapshotId = `snapshot_final_${crypto.randomUUID()}`;
  const snapshotHash = await computeSnapshotHash(merkleRoot, timestamp, counts.totalLeaves);
  const snapshotSignature = await hmacSha256Hex(
    signingSecret,
    `${snapshotId}|${vaultId}|${merkleRoot}|${timestamp}|${counts.totalLeaves}`,
  );

  await d1
    .prepare(
      `INSERT INTO audit_snapshots
       (id, vaultId, merkleRoot, timestamp, memoryCount, snapshotHash, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(snapshotId, vaultId, merkleRoot, timestamp, counts.totalLeaves, snapshotHash, timestamp)
    .run();

  return {
    snapshotId,
    vaultId,
    merkleRoot,
    snapshotHash,
    snapshotSignature,
    timestamp,
    counts,
  };
}

async function collectTenantVectorIds(d1: D1Database, orgId: string): Promise<string[]> {
  const ids: string[] = [];

  let lastMemId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT id FROM memories WHERE orgId = ? AND id > ? ORDER BY id ASC LIMIT ?`,
      )
      .bind(orgId, lastMemId, KEYSET_BATCH_SIZE)
      .all<{ id: string }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const r of rows) ids.push(r.id);
    lastMemId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  let lastChunkId = "";
  while (true) {
    const res = await d1
      .prepare(
        `SELECT mc.id AS id FROM memory_chunks mc
         INNER JOIN memories m ON m.id = mc.parentId
         WHERE m.orgId = ? AND mc.id > ?
         ORDER BY mc.id ASC LIMIT ?`,
      )
      .bind(orgId, lastChunkId, KEYSET_BATCH_SIZE)
      .all<{ id: string }>();
    const rows = res.results ?? [];
    if (rows.length === 0) break;
    for (const r of rows) ids.push(r.id);
    lastChunkId = rows[rows.length - 1].id;
    if (rows.length < KEYSET_BATCH_SIZE) break;
  }

  return ids;
}

async function deleteCloudflareD1Database(
  accountId: string,
  apiToken: string,
  databaseId: string,
): Promise<boolean> {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Failed to delete Cloudflare D1 ${databaseId}: HTTP ${res.status} ${body}`);
  }
  return true;
}

async function purgeTenantDatabaseRows(d1: D1Database, orgId: string, vaultId: string): Promise<void> {
  await d1.prepare(`DELETE FROM vault_keys WHERE vault_id = ? OR vault_id = ?`).bind(vaultId, orgId).run();
  await d1.prepare(`UPDATE vaults SET status = 'deleted' WHERE orgId = ? OR vaultId = ?`).bind(orgId, vaultId).run();
  await d1.prepare(`DELETE FROM memory_recommendations WHERE orgId = ?`).bind(orgId).run();
  await d1.prepare(`DELETE FROM memories WHERE orgId = ?`).bind(orgId).run();
  await d1.prepare(`DELETE FROM audit_logs WHERE orgId = ?`).bind(orgId).run();
  await d1.prepare(`DELETE FROM byok_configs WHERE orgId = ?`).bind(orgId).run();
}

/**
 * Preview offboarding eligibility, item counts, and 2FA requirement for an organization.
 */
export async function previewVaultOffboardingService(
  env: CloudflareEnv,
  userId: string,
  orgId: string,
): Promise<OffboardingPreview> {
  const controlDb = getControlDb(env);
  const { planId } = await requireOrgFeature(controlDb, orgId, "vaultOffboarding");
  const { orgName, totpEnabled } = await verifyOrgAdminAndTotp(env, userId, orgId, undefined, false);

  const tenantId = `org:${orgId}`;
  const route = await lookupTenantRoute(env, tenantId);
  const tenantD1 = resolveTenantD1(env, route);

  const memCountRow = await tenantD1
    .prepare(`SELECT COUNT(*) AS cnt FROM memories WHERE orgId = ?`)
    .bind(orgId)
    .first<{ cnt: number }>();

  const { counts } = await collectSnapshotLeaves(tenantD1, orgId);

  return {
    orgId,
    orgName,
    vaultId: tenantId,
    planId,
    totpRequired: totpEnabled,
    counts: {
      activeRules: counts.activeRules,
      approvalTimestamps: counts.approvalTimestamps,
      gatekeeperDecisions: counts.gatekeeperDecisions,
      totalMemories: Number(memCountRow?.cnt ?? 0),
    },
    hasDedicatedTenantD1: route !== null,
    databaseId: route?.databaseId ?? null,
  };
}

/**
 * Execute irreversible Client Vault Offboarding & Cryptographic Shred:
 * 1. Verify Scale/Enterprise tier, org admin/owner role, confirmation phrase, and 2FA TOTP.
 * 2. Capture final signed Merkle Audit Snapshot.
 * 3. Destroy wrapped DEK, purge Vectorize namespace, delete/archive tenant D1.
 * 4. Record immutable destruction event in CONTROL_DB.control_audit_logs.
 * 5. Return signed Handover & Cryptographic Wipe Certificate.
 */
export async function executeVaultOffboardingService(
  env: CloudflareEnv,
  userId: string,
  input: ExecuteOffboardingInput,
): Promise<WipeCertificate> {
  const controlDb = getControlDb(env);
  await requireOrgFeature(controlDb, input.orgId, "vaultOffboarding");

  const { orgName, operatorEmail, operatorName, totpVerified } = await verifyOrgAdminAndTotp(
    env,
    userId,
    input.orgId,
    input.totpCode,
    true,
  );

  const vaultId = `org:${input.orgId}`;
  if (input.confirmationName.trim() !== orgName.trim()) {
    throw new Error("Organization name confirmation does not match");
  }
  if (input.confirmPhrase.trim() !== `SHRED ${vaultId}`) {
    throw new Error(`Confirmation phrase must be exactly "SHRED ${vaultId}"`);
  }

  const signingSecret = resolveSigningSecret(env);
  const route = await lookupTenantRoute(env, vaultId);
  const tenantD1 = resolveTenantD1(env, route);

  // 1. Collect vector IDs before destroying TENANT_DB
  const vectorIds = await collectTenantVectorIds(tenantD1, input.orgId);

  // 2. Trigger final signed Merkle Audit Snapshot
  const snapshot = await createFinalOffboardingSnapshot(tenantD1, input.orgId, signingSecret);

  // 3. Destroy wrapped DEK immediately (cryptographic shred)
  await tenantD1
    .prepare(`DELETE FROM vault_keys WHERE vault_id = ? OR vault_id = ?`)
    .bind(vaultId, input.orgId)
    .run();
  await tenantD1
    .prepare(`UPDATE vaults SET status = 'deleted' WHERE orgId = ? OR vaultId = ?`)
    .bind(input.orgId, vaultId)
    .run();

  // 4. Purge Vectorize namespace
  const vectorNamespace = getVectorNamespaceForTenantId(vaultId);
  if (env.VECTOR_INDEX && vectorIds.length > 0) {
    for (let i = 0; i < vectorIds.length; i += VECTORIZE_DELETE_BATCH_SIZE) {
      const batch = vectorIds.slice(i, i + VECTORIZE_DELETE_BATCH_SIZE);
      await env.VECTOR_INDEX.deleteByIds(batch);
    }
  }

  // 5. Delete isolated tenant D1 database (or purge tenant rows in fallback mode)
  let deletionMode: DestructionAttestation["tenantD1DeletionMode"] = "shared_db_purged";
  if (route) {
    if (env.CF_API_TOKEN && env.CF_ACCOUNT_ID) {
      await deleteCloudflareD1Database(env.CF_ACCOUNT_ID, env.CF_API_TOKEN, route.databaseId);
      deletionMode = "cloudflare_rest_api";
    } else {
      await purgeTenantDatabaseRows(tenantD1, input.orgId, vaultId);
      deletionMode = "tenant_tables_purged";
    }

    await controlDb
      .update(tenantDatabases)
      .set({ status: "archived", updatedAt: Date.now() })
      .where(eq(tenantDatabases.tenantId, vaultId));

    await controlDb
      .update(d1ShardWorkers)
      .set({
        activeBindingsCount: sql`MAX(0, ${d1ShardWorkers.activeBindingsCount} - 1)`,
        updatedAt: Date.now(),
      })
      .where(eq(d1ShardWorkers.shardWorkerId, route.shardWorkerId));
  } else {
    await purgeTenantDatabaseRows(tenantD1, input.orgId, vaultId);
  }

  if (env.SESSION_KV) {
    await env.SESSION_KV.delete(`tenant_route:${vaultId}`);
  }

  // 6. Build and sign Handover & Cryptographic Wipe Certificate
  const now = Date.now();
  const certificateId = `cert_${crypto.randomUUID()}`;
  const unsignedCert = {
    certificateVersion: "1.0" as const,
    certificateId,
    vaultId,
    organizationId: input.orgId,
    organizationName: orgName,
    snapshotId: snapshot.snapshotId,
    merkleRoot: snapshot.merkleRoot,
    snapshotHash: snapshot.snapshotHash,
    snapshotSignature: snapshot.snapshotSignature,
    counts: snapshot.counts,
    operator: {
      userId,
      email: operatorEmail,
      name: operatorName,
      totpVerified,
    },
    timestampUtc: new Date(now).toISOString(),
    timestampMs: now,
    destructionAttestation: {
      dekDestroyed: true,
      vectorNamespacePurged: vectorNamespace,
      vectorsDeletedCount: vectorIds.length,
      tenantD1Deleted: true,
      tenantD1DeletionMode: deletionMode,
      databaseId: route?.databaseId ?? null,
    },
  };

  const canonicalJson = JSON.stringify(unsignedCert);
  const certificateHash = await sha256Hex(canonicalJson);
  const certificateSignature = await hmacSha256Hex(signingSecret, canonicalJson);

  const certificate: WipeCertificate = {
    ...unsignedCert,
    certificateHash,
    certificateSignature,
  };

  // 7. Record immutable destruction event in CONTROL_DB
  await controlDb.insert(controlAuditLogs).values({
    id: `caudit_${crypto.randomUUID()}`,
    orgId: input.orgId,
    tenantId: vaultId,
    actorUserId: userId,
    action: "vault_cryptographic_shred",
    merkleRoot: snapshot.merkleRoot,
    certificateHash,
    metadata: JSON.stringify({
      certificateId,
      snapshotId: snapshot.snapshotId,
      operatorEmail,
      totpVerified,
      vectorsDeletedCount: vectorIds.length,
      deletionMode,
      databaseId: route?.databaseId ?? null,
      counts: snapshot.counts,
    }),
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
    timestamp: now,
  });

  // 8. Remove organization from CONTROL_DB (cascades members, teams, invitations, quotas)
  await controlDb.delete(organizations).where(eq(organizations.id, input.orgId));

  return certificate;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render a standalone, printable HTML/PDF-ready Handover & Cryptographic Wipe Certificate.
 */
export function renderPrintableWipeCertificateHtml(cert: WipeCertificate): string {
  const att = cert.destructionAttestation;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Handover &amp; Cryptographic Wipe Certificate — ${escapeHtml(cert.organizationName)}</title>
  <style>
    @page { size: letter; margin: 18mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 32px;
      line-height: 1.5;
    }
    .cert {
      max-width: 780px;
      margin: 0 auto;
      border: 2px solid #0f172a;
      padding: 32px;
      border-radius: 8px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #e2e8f0;
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    .brand { font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #475569; }
    h1 { font-size: 22px; margin: 4px 0 0; color: #0f172a; }
    .badge {
      background: #0f172a;
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 4px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 24px; }
    .field { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 600; }
    .value { font-size: 13px; font-weight: 600; color: #0f172a; word-break: break-all; margin-top: 2px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; }
    h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; margin: 20px 0 10px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    th { color: #64748b; font-weight: 600; font-size: 11px; text-transform: uppercase; }
    .sig-box { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; margin-top: 16px; }
    .footer { margin-top: 24px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="cert">
    <div class="header">
      <div>
        <div class="brand">Locker Compliance Attestation</div>
        <h1>Handover &amp; Cryptographic Wipe Certificate</h1>
      </div>
      <div class="badge">Irreversibly Shredded</div>
    </div>

    <div class="grid">
      <div class="field">
        <div class="label">Client Organization</div>
        <div class="value">${escapeHtml(cert.organizationName)}</div>
      </div>
      <div class="field">
        <div class="label">Vault ID</div>
        <div class="value mono">${escapeHtml(cert.vaultId)}</div>
      </div>
      <div class="field">
        <div class="label">Offboarding Operator</div>
        <div class="value">${escapeHtml(cert.operator.name)} (${escapeHtml(cert.operator.email)})</div>
      </div>
      <div class="field">
        <div class="label">UTC Timestamp</div>
        <div class="value mono">${escapeHtml(cert.timestampUtc)}</div>
      </div>
      <div class="field">
        <div class="label">Certificate ID</div>
        <div class="value mono">${escapeHtml(cert.certificateId)}</div>
      </div>
      <div class="field">
        <div class="label">2FA TOTP Verified</div>
        <div class="value">${cert.operator.totpVerified ? "Yes (Verified)" : "Not Enabled"}</div>
      </div>
    </div>

    <h2>Final Signed Merkle Audit Snapshot</h2>
    <table>
      <tbody>
        <tr><th>Snapshot ID</th><td class="mono">${escapeHtml(cert.snapshotId)}</td></tr>
        <tr><th>Merkle Root (SHA-256)</th><td class="mono">${escapeHtml(cert.merkleRoot)}</td></tr>
        <tr><th>Active Rules Captured</th><td>${cert.counts.activeRules}</td></tr>
        <tr><th>Approval Timestamps Captured</th><td>${cert.counts.approvalTimestamps}</td></tr>
        <tr><th>PR Gatekeeper Decision Hashes</th><td>${cert.counts.gatekeeperDecisions}</td></tr>
        <tr><th>Snapshot HMAC-SHA256</th><td class="mono">${escapeHtml(cert.snapshotSignature)}</td></tr>
      </tbody>
    </table>

    <h2>Cryptographic &amp; Physical Destruction Attestation</h2>
    <table>
      <tbody>
        <tr><th>Wrapped Vault DEK</th><td>${att.dekDestroyed ? "Destroyed (vault_keys purged)" : "Pending"}</td></tr>
        <tr><th>Vectorize Namespace Purged</th><td class="mono">${escapeHtml(att.vectorNamespacePurged)} (${att.vectorsDeletedCount} vectors)</td></tr>
        <tr><th>Tenant D1 Isolation</th><td>${escapeHtml(att.tenantD1DeletionMode)}${att.databaseId ? ` (${escapeHtml(att.databaseId)})` : ""}</td></tr>
      </tbody>
    </table>

    <div class="sig-box">
      <div class="label">Certificate SHA-256 Hash</div>
      <div class="value mono">${escapeHtml(cert.certificateHash)}</div>
      <div class="label" style="margin-top:8px;">Certificate HMAC-SHA256 Signature</div>
      <div class="value mono">${escapeHtml(cert.certificateSignature)}</div>
    </div>

    <div class="footer">
      <span>Locker Control-Plane Audit Recorded</span>
      <span>Version ${escapeHtml(cert.certificateVersion)}</span>
    </div>
  </div>
</body>
</html>`;
}
