import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  executeVaultOffboardingService,
  previewVaultOffboardingService,
  renderPrintableWipeCertificateHtml,
} from "~/server/offboarding";
import { encrypt, getOrCreateVaultKey } from "~/server/crypto";
import { PlanGateError } from "~/server/planGate";
import type { CloudflareEnv } from "~/types/cloudflare";

function createInMemorySqliteD1(initialSql?: string) {
  // Dynamic import guard handled synchronously via node:sqlite in Node 22+
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  if (initialSql) sqlite.exec(initialSql);

  const makeStmt = (sqlText: string, params: unknown[] = []) => ({
    bind: (...bound: unknown[]) => makeStmt(sqlText, bound),
    all: async () => {
      const stmt = sqlite.prepare(sqlText);
      const rows = stmt.all(...params);
      return { results: rows, success: true, meta: {} };
    },
    first: async () => {
      const stmt = sqlite.prepare(sqlText);
      const row = stmt.get(...params);
      return row ?? null;
    },
    raw: async () => {
      const stmt = sqlite.prepare(sqlText);
      const rows = stmt.all(...params) as Array<Record<string, unknown>>;
      return rows.map((r) => Object.values(r));
    },
    run: async () => {
      const stmt = sqlite.prepare(sqlText);
      const info = stmt.run(...params);
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  return {
    sqlite,
    prepare: (sqlText: string) => makeStmt(sqlText),
    batch: async (stmts: Array<{ all: () => Promise<unknown> }>) =>
      Promise.all(stmts.map((s) => s.all())),
    exec: async (q: string) => {
      sqlite.exec(q);
      return { count: 0, duration: 0 };
    },
  };
}

const CONTROL_TEST_DDL = `
  CREATE TABLE user (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    emailVerified INTEGER NOT NULL DEFAULT 0,
    image TEXT,
    writePasscodeHash TEXT,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  );
  CREATE TABLE organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    plan TEXT NOT NULL DEFAULT 'free',
    settings TEXT NOT NULL DEFAULT '{}',
    billingCustomerId TEXT,
    billingSubscriptionId TEXT,
    planActivatedAt INTEGER,
    planExpiresAt INTEGER,
    memoryVersionRetentionDays INTEGER NOT NULL DEFAULT 365,
    memoryVersionRetentionCount INTEGER NOT NULL DEFAULT 50,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE organization_members (
    orgId TEXT NOT NULL,
    userId TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    joinedAt INTEGER NOT NULL
  );
  CREATE TABLE org_quotas (
    orgId TEXT PRIMARY KEY,
    plan TEXT NOT NULL DEFAULT 'free',
    maxMemories INTEGER NOT NULL DEFAULT 500,
    maxMonthlyTokens INTEGER NOT NULL DEFAULT 100000,
    updatedAt INTEGER NOT NULL
  );
  CREATE TABLE system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updatedAt INTEGER NOT NULL
  );
  CREATE TABLE totp_secrets (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    secret TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    backupCodes TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    verifiedAt INTEGER
  );
  CREATE TABLE vault_keys (
    vault_id TEXT PRIMARY KEY,
    wrapped_dek TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE d1_shard_workers (
    shard_worker_id TEXT PRIMARY KEY,
    service_binding TEXT NOT NULL UNIQUE,
    active_bindings_count INTEGER NOT NULL DEFAULT 0,
    max_bindings INTEGER NOT NULL DEFAULT 4000,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE tenant_databases (
    tenant_id TEXT PRIMARY KEY,
    database_id TEXT NOT NULL UNIQUE,
    database_name TEXT NOT NULL,
    shard_worker_id TEXT NOT NULL,
    binding_name TEXT NOT NULL,
    schema_version INTEGER NOT NULL DEFAULT 1,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE control_audit_logs (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    merkle_root TEXT,
    certificate_hash TEXT,
    metadata TEXT,
    ip_address TEXT,
    user_agent TEXT,
    timestamp INTEGER NOT NULL
  );
`;

const TENANT_TEST_DDL = `
  CREATE TABLE vaults (
    id TEXT PRIMARY KEY,
    orgId TEXT NOT NULL,
    vaultId TEXT NOT NULL UNIQUE,
    masterKekRef TEXT NOT NULL,
    provisionedAt INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE vault_keys (
    vault_id TEXT PRIMARY KEY,
    wrapped_dek TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE byok_configs (
    id TEXT PRIMARY KEY,
    orgId TEXT NOT NULL UNIQUE,
    keySource TEXT NOT NULL,
    kmsUrl TEXT,
    kmsKeyRef TEXT,
    kmsApiKeyHash TEXT,
    isActive INTEGER NOT NULL DEFAULT 0,
    lastVerifiedAt INTEGER,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  );
  CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    orgId TEXT,
    fact TEXT NOT NULL,
    category TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '',
    timestamp INTEGER NOT NULL,
    isActive INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE memory_chunks (
    id TEXT PRIMARY KEY,
    parentId TEXT NOT NULL,
    chunkIndex INTEGER NOT NULL,
    startOffset INTEGER NOT NULL,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE memory_recommendations (
    id TEXT PRIMARY KEY,
    orgId TEXT,
    userId TEXT NOT NULL,
    fact TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewedBy TEXT,
    reviewedAt INTEGER,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE jit_access_requests (
    id TEXT PRIMARY KEY,
    tokenId TEXT NOT NULL,
    userId TEXT NOT NULL,
    mcpMethod TEXT NOT NULL,
    mcpArgs TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewedAt INTEGER,
    reviewedBy TEXT,
    createdAt INTEGER NOT NULL
  );
  CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    orgId TEXT,
    userId TEXT NOT NULL,
    tokenId TEXT,
    action TEXT NOT NULL,
    memoryId TEXT,
    timestamp INTEGER NOT NULL,
    metadata TEXT
  );
  CREATE TABLE audit_snapshots (
    id TEXT PRIMARY KEY,
    vaultId TEXT NOT NULL,
    merkleRoot TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    memoryCount INTEGER NOT NULL,
    snapshotHash TEXT NOT NULL,
    createdAt INTEGER NOT NULL
  );
`;

async function generateCurrentTotp(base32Secret: string): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = base32Secret.toUpperCase().replace(/=/g, "");
  const bytes = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let val = 0;
  let valBits = 0;
  let idx = 0;
  for (const ch of clean) {
    val = (val << 5) | alphabet.indexOf(ch);
    valBits += 5;
    if (valBits >= 8) {
      bytes[idx++] = (val >>> (valBits - 8)) & 255;
      valBits -= 8;
    }
  }
  const step = Math.floor(Date.now() / 1000 / 30);
  const msg = new Uint8Array(8);
  let t = step;
  for (let i = 7; i >= 0; i--) {
    msg[i] = t & 0xff;
    t = t >>> 8;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    bytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = hmac[hmac.length - 1] & 0xf;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, "0");
}

describe("Client Vault Offboarding & Cryptographic Wipe Certificates", () => {
  const ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const ORG_ID = "org-acme-001";
  const USER_ID = "user-owner-001";
  const VAULT_ID = `org:${ORG_ID}`;

  let controlD1: ReturnType<typeof createInMemorySqliteD1>;
  let tenantD1: ReturnType<typeof createInMemorySqliteD1>;
  let kvStore: Map<string, string>;
  let deletedVectorIds: string[];
  let env: CloudflareEnv;

  beforeEach(() => {
    controlD1 = createInMemorySqliteD1(CONTROL_TEST_DDL);
    tenantD1 = createInMemorySqliteD1(TENANT_TEST_DDL);
    kvStore = new Map<string, string>();
    deletedVectorIds = [];

    const now = Date.now();
    controlD1.sqlite.exec(`
      INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('${USER_ID}', 'Alice Owner', 'alice@agency.dev', ${now}, ${now});
      INSERT INTO organizations (id, name, plan, createdAt) VALUES ('${ORG_ID}', 'Acme Client', 'scale', ${now});
      INSERT INTO organization_members (orgId, userId, role, joinedAt) VALUES ('${ORG_ID}', '${USER_ID}', 'owner', ${now});
      INSERT INTO org_quotas (orgId, plan, updatedAt) VALUES ('${ORG_ID}', 'scale', ${now});
      INSERT INTO d1_shard_workers (shard_worker_id, service_binding, active_bindings_count, created_at, updated_at)
        VALUES ('d1-shard-01', 'D1_SHARD_01', 1, ${now}, ${now});
      INSERT INTO tenant_databases (tenant_id, database_id, database_name, shard_worker_id, binding_name, created_at, updated_at)
        VALUES ('${VAULT_ID}', 'd1-uuid-acme', 'locker-org-acme', 'd1-shard-01', 'T_ACME', ${now}, ${now});
    `);

    tenantD1.sqlite.exec(`
      INSERT INTO vaults (id, orgId, vaultId, masterKekRef, provisionedAt, status)
        VALUES ('v1', '${ORG_ID}', '${VAULT_ID}', 'env:ENCRYPTION_KEY', ${now}, 'active');
      INSERT INTO vault_keys (vault_id, wrapped_dek, created_at)
        VALUES ('${VAULT_ID}', 'ivhex:wrappeddekhex', ${now});
      INSERT INTO memories (id, userId, orgId, fact, category, timestamp, isActive)
        VALUES ('mem-1', '${USER_ID}', '${ORG_ID}', 'enc:rule1', 'rules', ${now}, 1),
               ('mem-2', '${USER_ID}', '${ORG_ID}', 'enc:rule2', 'rules', ${now}, 1);
      INSERT INTO memory_chunks (id, parentId, chunkIndex, startOffset, createdAt)
        VALUES ('mem-1_chunk_0', 'mem-1', 0, 0, ${now});
      INSERT INTO memory_recommendations (id, orgId, userId, fact, category, status, reviewedBy, reviewedAt, createdAt)
        VALUES ('rec-1', '${ORG_ID}', '${USER_ID}', 'enc:rec', 'rules', 'approved', '${USER_ID}', ${now}, ${now});
      INSERT INTO jit_access_requests (id, tokenId, userId, mcpMethod, mcpArgs, status, reviewedAt, reviewedBy, createdAt)
        VALUES ('jit-1', 'tok-1', '${USER_ID}', 'recall_context', '{}', 'approved', ${now}, '${USER_ID}', ${now});
      INSERT INTO audit_logs (id, orgId, userId, action, memoryId, timestamp, metadata)
        VALUES ('aud-1', '${ORG_ID}', '${USER_ID}', 'pr_gatekeeper_decision', 'mem-1', ${now}, '{"decision":"pass"}');
    `);

    kvStore.set(
      `tenant_route:${VAULT_ID}`,
      JSON.stringify({
        tenantId: VAULT_ID,
        databaseId: "d1-uuid-acme",
        databaseName: "locker-org-acme",
        shardWorkerId: "d1-shard-01",
        serviceBinding: "D1_SHARD_01",
        bindingName: "T_ACME",
        schemaVersion: 1,
      }),
    );

    env = {
      DB: controlD1 as any,
      CONTROL_DB: controlD1 as any,
      T_ACME: tenantD1 as any,
      ENCRYPTION_KEY,
      EXPORT_SIGNING_KEY: "test-signing-secret-key",
      BETTER_AUTH_SECRET: "test-auth-secret",
      SESSION_KV: {
        get: async (k: string, type?: string) => {
          const v = kvStore.get(k) ?? null;
          if (!v) return null;
          return type === "json" ? JSON.parse(v) : v;
        },
        put: async (k: string, v: string) => {
          kvStore.set(k, v);
        },
        delete: async (k: string) => {
          kvStore.delete(k);
        },
      } as any,
      VECTOR_INDEX: {
        deleteByIds: async (ids: string[]) => {
          deletedVectorIds.push(...ids);
          return { count: ids.length };
        },
      } as any,
    } as unknown as CloudflareEnv;
  });

  it("gates offboarding to Scale/Enterprise tiers and rejects Free tier", async () => {
    controlD1.sqlite.exec(`UPDATE org_quotas SET plan = 'free' WHERE orgId = '${ORG_ID}';`);
    await expect(previewVaultOffboardingService(env, USER_ID, ORG_ID)).rejects.toThrow(
      PlanGateError,
    );
  });

  it("rejects non-admin organization members", async () => {
    controlD1.sqlite.exec(
      `UPDATE organization_members SET role = 'member' WHERE orgId = '${ORG_ID}' AND userId = '${USER_ID}';`,
    );
    await expect(previewVaultOffboardingService(env, USER_ID, ORG_ID)).rejects.toThrow(
      /Forbidden/,
    );
  });

  it("enforces 2FA TOTP verification when enabled for operator", async () => {
    const totpSecret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    const userKey = await getOrCreateVaultKey(controlD1 as any, ENCRYPTION_KEY, USER_ID);
    const encSecret = await encrypt(totpSecret, userKey);
    controlD1.sqlite.exec(`
      INSERT INTO totp_secrets (id, userId, secret, verified, backupCodes, createdAt)
      VALUES ('totp-1', '${USER_ID}', '${encSecret}', 1, '[]', ${Date.now()});
    `);

    await expect(
      executeVaultOffboardingService(env, USER_ID, {
        orgId: ORG_ID,
        confirmationName: "Acme Client",
        confirmPhrase: `SHRED ${VAULT_ID}`,
      }),
    ).rejects.toThrow(/TOTP/);

    await expect(
      executeVaultOffboardingService(env, USER_ID, {
        orgId: ORG_ID,
        confirmationName: "Acme Client",
        confirmPhrase: `SHRED ${VAULT_ID}`,
        totpCode: "000000",
      }),
    ).rejects.toThrow(/Invalid 2FA TOTP/);

    const validCode = await generateCurrentTotp(totpSecret);
    const cert = await executeVaultOffboardingService(env, USER_ID, {
      orgId: ORG_ID,
      confirmationName: "Acme Client",
      confirmPhrase: `SHRED ${VAULT_ID}`,
      totpCode: validCode,
    });

    expect(cert.operator.totpVerified).toBe(true);
    expect(cert.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
  });

  it("creates final signed Merkle snapshot, shreds DEK/Vectorize/D1, logs to CONTROL_DB, and renders HTML certificate", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));

    env.CF_API_TOKEN = "cf-test-token";
    env.CF_ACCOUNT_ID = "cf-test-account";

    const preview = await previewVaultOffboardingService(env, USER_ID, ORG_ID);
    expect(preview.counts.activeRules).toBe(2);
    expect(preview.counts.approvalTimestamps).toBe(2);
    expect(preview.counts.gatekeeperDecisions).toBe(1);
    expect(preview.hasDedicatedTenantD1).toBe(true);

    const cert = await executeVaultOffboardingService(env, USER_ID, {
      orgId: ORG_ID,
      confirmationName: "Acme Client",
      confirmPhrase: `SHRED ${VAULT_ID}`,
      ipAddress: "203.0.113.10",
      userAgent: "vitest",
    });

    expect(cert.vaultId).toBe(VAULT_ID);
    expect(cert.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
    expect(cert.snapshotSignature).toMatch(/^[0-9a-f]{64}$/);
    expect(cert.certificateSignature).toMatch(/^[0-9a-f]{64}$/);
    expect(cert.destructionAttestation.dekDestroyed).toBe(true);
    expect(cert.destructionAttestation.vectorNamespacePurged).toBe(`org_${ORG_ID}`);
    expect(cert.destructionAttestation.vectorsDeletedCount).toBe(3);
    expect(cert.destructionAttestation.tenantD1DeletionMode).toBe("cloudflare_rest_api");
    expect(deletedVectorIds).toEqual(["mem-1", "mem-2", "mem-1_chunk_0"]);

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/accounts/cf-test-account/d1/database/d1-uuid-acme"),
      expect.objectContaining({ method: "DELETE" }),
    );
    fetchSpy.mockRestore();

    // DEK destroyed in tenant D1
    const remainingKeys = tenantD1.sqlite.prepare("SELECT count(*) AS cnt FROM vault_keys").get() as {
      cnt: number;
    };
    expect(remainingKeys.cnt).toBe(0);

    // Final snapshot persisted in tenant D1
    const snapshots = tenantD1.sqlite.prepare("SELECT merkleRoot FROM audit_snapshots").all() as Array<{
      merkleRoot: string;
    }>;
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].merkleRoot).toBe(cert.merkleRoot);

    // Tenant route archived & KV cache cleared
    const dbRow = controlD1.sqlite
      .prepare("SELECT status FROM tenant_databases WHERE tenant_id = ?")
      .get(VAULT_ID) as { status: string };
    expect(dbRow.status).toBe("archived");
    expect(kvStore.has(`tenant_route:${VAULT_ID}`)).toBe(false);

    // Immutable destruction event recorded in CONTROL_DB
    const auditRow = controlD1.sqlite
      .prepare("SELECT action, merkle_root, certificate_hash FROM control_audit_logs WHERE org_id = ?")
      .get(ORG_ID) as { action: string; merkle_root: string; certificate_hash: string };
    expect(auditRow.action).toBe("vault_cryptographic_shred");
    expect(auditRow.merkle_root).toBe(cert.merkleRoot);
    expect(auditRow.certificate_hash).toBe(cert.certificateHash);

    // Printable HTML certificate renders all required fields
    const html = renderPrintableWipeCertificateHtml(cert);
    expect(html).toContain("Handover &amp; Cryptographic Wipe Certificate");
    expect(html).toContain(cert.merkleRoot);
    expect(html).toContain(cert.vaultId);
    expect(html).toContain(cert.operator.email);
    expect(html).toContain(cert.timestampUtc);
    expect(html).toContain("@media print");
  });
});
