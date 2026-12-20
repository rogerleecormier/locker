import { and, eq, inArray, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "~/db/schema";
import {
  apiTokens,
  controlAuditLogs,
  oauthAccessTokensV2,
  oauthRefreshTokens,
  organizationMembers,
  organizations,
  sessions,
  ssoConfigs,
  ssoDirectoryLinks,
  ssoDomains,
  teamMembers,
  teams,
  users,
  workosWebhookEvents,
} from "~/db/controlSchema";
import { jitAccessRequests } from "~/db/schema";
import { planHasFeature, resolvePlan } from "~/lib/plans";
import { updateSubscriptionSeats } from "~/server/billing";
import type { CloudflareEnv } from "~/types/cloudflare";

const WORKOS_API_BASE = "https://api.workos.com";
const WEBHOOK_TOLERANCE_MS = 180_000; // 3 minutes

// ── Types ─────────────────────────────────────────────────────────────────────

export interface WorkosSsoProfile {
  id: string;
  idp_id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  organization_id: string;
  connection_id: string;
  connection_type?: string;
  groups?: string[];
  raw_attributes?: Record<string, unknown>;
}

export interface ResolvedWorkosOrg {
  orgId: string;
  orgName: string;
  workosOrganizationId: string;
  workosConnectionId: string | null;
  enforced: boolean;
}

export interface WorkosWebhookPayload {
  id: string;
  event: string;
  created_at?: string;
  data: Record<string, any>;
}

// ── Domain Matching ───────────────────────────────────────────────────────────

export function extractEmailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf("@");
  if (atIdx <= 0 || atIdx === trimmed.length - 1) return null;
  const domain = trimmed.slice(atIdx + 1);
  if (!domain || /\s/.test(domain) || !domain.includes(".")) return null;
  return domain;
}

/**
 * Resolves an active, verified WorkOS SSO configuration for the given email's domain.
 * Returns null if the domain is unverified, SSO is inactive, or the org's plan
 * does not include `enterpriseSSO` (Scale / Enterprise).
 */
export async function resolveWorkosOrgByEmail(
  db: ReturnType<typeof drizzle<typeof schema>>,
  email: string,
): Promise<ResolvedWorkosOrg | null> {
  const domain = extractEmailDomain(email);
  if (!domain) return null;

  const row = await db
    .select({
      orgId: organizations.id,
      orgName: organizations.name,
      orgPlan: organizations.plan,
      domainVerified: ssoDomains.verified,
      provider: ssoConfigs.provider,
      isActive: ssoConfigs.isActive,
      enforced: ssoConfigs.enforced,
      workosOrganizationId: ssoConfigs.workosOrganizationId,
      workosConnectionId: ssoConfigs.workosConnectionId,
    })
    .from(ssoDomains)
    .innerJoin(organizations, eq(organizations.id, ssoDomains.orgId))
    .innerJoin(ssoConfigs, eq(ssoConfigs.orgId, ssoDomains.orgId))
    .where(and(eq(ssoDomains.domain, domain), eq(ssoDomains.verified, true)))
    .limit(1)
    .get();

  if (!row) return null;
  if (!row.isActive || row.provider !== "workos" || !row.workosOrganizationId) return null;

  const plan = resolvePlan(row.orgPlan);
  if (!planHasFeature(plan, "enterpriseSSO")) return null;

  return {
    orgId: row.orgId,
    orgName: row.orgName,
    workosOrganizationId: row.workosOrganizationId,
    workosConnectionId: row.workosConnectionId ?? null,
    enforced: Boolean(row.enforced),
  };
}

// ── Workers-Native WorkOS REST Client ─────────────────────────────────────────

function requireWorkosApiKey(env: CloudflareEnv): string {
  if (!env.WORKOS_API_KEY) {
    throw new Error("WORKOS_API_KEY is not configured");
  }
  return env.WORKOS_API_KEY;
}

function requireWorkosClientId(env: CloudflareEnv): string {
  if (!env.WORKOS_CLIENT_ID) {
    throw new Error("WORKOS_CLIENT_ID is not configured");
  }
  return env.WORKOS_CLIENT_ID;
}

export async function createWorkosOrganization(
  env: CloudflareEnv,
  input: { name: string; domains: string[] },
): Promise<{ id: string; name: string }> {
  const apiKey = requireWorkosApiKey(env);
  const res = await fetch(`${WORKOS_API_BASE}/organizations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: input.name,
      domain_data: input.domains.map((d) => ({ domain: d.toLowerCase(), state: "verified" })),
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`WorkOS createOrganization failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as { id: string; name: string };
}

export async function generateWorkosPortalLink(
  env: CloudflareEnv,
  input: { organizationId: string; intent: "sso" | "dsync"; returnUrl: string },
): Promise<{ link: string }> {
  const apiKey = requireWorkosApiKey(env);
  const res = await fetch(`${WORKOS_API_BASE}/portal/generate_link`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      organization: input.organizationId,
      intent: input.intent,
      return_url: input.returnUrl,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`WorkOS generatePortalLink failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as { link: string };
}

export function buildWorkosAuthorizationUrl(
  env: CloudflareEnv,
  input: {
    organizationId: string;
    connectionId?: string | null;
    redirectUri: string;
    state: string;
    loginHint?: string;
  },
): string {
  const clientId = requireWorkosClientId(env);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    state: input.state,
  });
  if (input.connectionId) {
    params.set("connection", input.connectionId);
  } else {
    params.set("organization", input.organizationId);
  }
  if (input.loginHint) {
    params.set("login_hint", input.loginHint);
  }
  return `${WORKOS_API_BASE}/sso/authorize?${params.toString()}`;
}

export async function authenticateWorkosCode(
  env: CloudflareEnv,
  code: string,
): Promise<WorkosSsoProfile> {
  const apiKey = requireWorkosApiKey(env);
  const clientId = requireWorkosClientId(env);
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: apiKey,
    grant_type: "authorization_code",
    code,
  });
  const res = await fetch(`${WORKOS_API_BASE}/sso/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`WorkOS SSO token exchange failed (${res.status}): ${detail}`);
  }
  const json = (await res.json()) as { profile: WorkosSsoProfile };
  if (!json.profile?.id || !json.profile?.email) {
    throw new Error("WorkOS SSO token response missing profile");
  }
  return json.profile;
}

// ── Webhook Signature Verification ────────────────────────────────────────────

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  const buf = new ArrayBuffer(hex.length / 2);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Verifies the `WorkOS-Signature` header (`t=<ms>, v1=<hex>`) against the raw
 * request body using Web Crypto constant-time `crypto.subtle.verify` and a
 * 180,000 ms (3-minute) timestamp tolerance.
 */
export async function verifyWorkosWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;

  let timestampRaw: string | null = null;
  let v1Hex: string | null = null;
  for (const part of signatureHeader.split(",")) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const k = trimmed.slice(0, eqIdx).trim();
    const v = trimmed.slice(eqIdx + 1).trim();
    if (k === "t") timestampRaw = v;
    else if (k === "v1") v1Hex = v;
  }

  if (!timestampRaw || !v1Hex) return false;
  const timestampMs = Number(timestampRaw);
  if (!Number.isFinite(timestampMs)) return false;
  if (Math.abs(nowMs - timestampMs) > WEBHOOK_TOLERANCE_MS) return false;

  const sigBytes = hexToBytes(v1Hex);
  if (!sigBytes) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(`${timestampRaw}.${rawBody}`));
}

// ── Immediate SCIM Deprovisioning & Team Revocation ───────────────────────────

/**
 * Immediately revokes all active Better Auth sessions, OAuth MCP tokens,
 * org/team API tokens, JIT elevated access grants, and Client Vault memberships
 * for a user within an organization without hard-deleting the user record.
 */
export async function revokeUserOrgAccess(
  env: CloudflareEnv,
  input: {
    orgId: string;
    userId: string;
    reason: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  },
): Promise<{
  sessionsRevoked: number;
  mcpTokensRevoked: number;
  jitGrantsRevoked: number;
}> {
  const db = drizzle(env.DB, { schema });
  const now = Date.now();
  const nowDate = new Date(now);

  // 1. Mark directory link inactive (never hard-delete user or audit trail)
  await db
    .update(ssoDirectoryLinks)
    .set({
      status: "inactive",
      deprovisionedAt: now,
      deprovisionReason: input.reason,
      updatedAt: now,
    })
    .where(and(eq(ssoDirectoryLinks.orgId, input.orgId), eq(ssoDirectoryLinks.userId, input.userId)));

  // 2. Delete active Better Auth sessions for immediate session invalidation
  const deletedSessions = await db
    .delete(sessions)
    .where(eq(sessions.userId, input.userId))
    .returning({ id: sessions.id })
    .all();

  // 3. Revoke all OAuth 2.1 MCP access & refresh tokens
  const revokedAccess = await db
    .update(oauthAccessTokensV2)
    .set({ revoked: nowDate })
    .where(eq(oauthAccessTokensV2.userId, input.userId))
    .returning({ id: oauthAccessTokensV2.id })
    .all();

  await db
    .update(oauthRefreshTokens)
    .set({ revoked: nowDate })
    .where(eq(oauthRefreshTokens.userId, input.userId));

  // 4. Remove Client Vault org & team memberships
  await db
    .delete(organizationMembers)
    .where(and(eq(organizationMembers.orgId, input.orgId), eq(organizationMembers.userId, input.userId)));
  await updateSubscriptionSeats(db, env, input.orgId);

  const orgTeams = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.orgId, input.orgId))
    .all();
  const orgTeamIds = orgTeams.map((t) => t.id);

  if (orgTeamIds.length > 0) {
    await db
      .delete(teamMembers)
      .where(and(inArray(teamMembers.teamId, orgTeamIds), eq(teamMembers.userId, input.userId)));
  }

  // 5. Delete org-scoped and team-scoped API tokens
  await db
    .delete(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, input.userId),
        eq(apiTokens.scopeType, "organization"),
        eq(apiTokens.scopeId, input.orgId),
      ),
    );

  if (orgTeamIds.length > 0) {
    await db
      .delete(apiTokens)
      .where(
        and(
          eq(apiTokens.userId, input.userId),
          eq(apiTokens.scopeType, "team"),
          inArray(apiTokens.scopeId, orgTeamIds),
        ),
      );
  }

  // 6. Revoke any active or pending JIT elevated access grants
  const revokedJit = await db
    .update(jitAccessRequests)
    .set({
      status: "denied",
      jitTokenHash: null,
      jitExpiresAt: null,
      reviewedAt: now,
      reviewNotes: input.reason,
    })
    .where(
      and(
        eq(jitAccessRequests.userId, input.userId),
        or(eq(jitAccessRequests.status, "pending"), eq(jitAccessRequests.status, "approved")),
      ),
    )
    .returning({ id: jitAccessRequests.id })
    .all();

  // 7. Immutable control-plane audit log
  await db.insert(controlAuditLogs).values({
    id: crypto.randomUUID(),
    orgId: input.orgId,
    tenantId: `org:${input.orgId}`,
    actorUserId: input.userId,
    action: "scim_user_deprovisioned",
    metadata: JSON.stringify({
      reason: input.reason,
      sessionsRevoked: deletedSessions.length,
      mcpTokensRevoked: revokedAccess.length,
      jitGrantsRevoked: revokedJit.length,
    }),
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
    timestamp: now,
  });

  return {
    sessionsRevoked: deletedSessions.length,
    mcpTokensRevoked: revokedAccess.length,
    jitGrantsRevoked: revokedJit.length,
  };
}

/**
 * Removes a user from a single client team, revoking team-scoped API tokens
 * and active JIT elevated access grants without revoking their org-wide access.
 */
export async function revokeUserTeamAccess(
  env: CloudflareEnv,
  input: {
    orgId: string;
    teamId: string;
    userId: string;
    reason: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  },
): Promise<{ jitGrantsRevoked: number }> {
  const db = drizzle(env.DB, { schema });
  const now = Date.now();

  await db
    .delete(teamMembers)
    .where(and(eq(teamMembers.teamId, input.teamId), eq(teamMembers.userId, input.userId)));

  await db
    .delete(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, input.userId),
        eq(apiTokens.scopeType, "team"),
        eq(apiTokens.scopeId, input.teamId),
      ),
    );

  const revokedJit = await db
    .update(jitAccessRequests)
    .set({
      status: "denied",
      jitTokenHash: null,
      jitExpiresAt: null,
      reviewedAt: now,
      reviewNotes: input.reason,
    })
    .where(
      and(
        eq(jitAccessRequests.userId, input.userId),
        or(eq(jitAccessRequests.status, "pending"), eq(jitAccessRequests.status, "approved")),
      ),
    )
    .returning({ id: jitAccessRequests.id })
    .all();

  await db.insert(controlAuditLogs).values({
    id: crypto.randomUUID(),
    orgId: input.orgId,
    tenantId: `org:${input.orgId}`,
    actorUserId: input.userId,
    action: "scim_team_removed",
    metadata: JSON.stringify({
      teamId: input.teamId,
      reason: input.reason,
      jitGrantsRevoked: revokedJit.length,
    }),
    ipAddress: input.ipAddress ?? null,
    userAgent: input.userAgent ?? null,
    timestamp: now,
  });

  return { jitGrantsRevoked: revokedJit.length };
}

// ── Webhook Event Dispatcher ──────────────────────────────────────────────────

async function resolveDirectoryUser(
  db: ReturnType<typeof drizzle<typeof schema>>,
  orgId: string,
  data: Record<string, any>,
): Promise<{ userId: string; linkId?: string; linkUpdatedAt?: number } | null> {
  const dirUserId = typeof data.id === "string" ? data.id : null;
  const idpId = typeof data.idp_id === "string" ? data.idp_id : null;
  const email = extractPrimaryEmail(data);

  if (idpId) {
    const byIdp = await db
      .select()
      .from(ssoDirectoryLinks)
      .where(and(eq(ssoDirectoryLinks.orgId, orgId), eq(ssoDirectoryLinks.idpId, idpId)))
      .limit(1)
      .get();
    if (byIdp) return { userId: byIdp.userId, linkId: byIdp.id, linkUpdatedAt: byIdp.updatedAt };
  }

  if (dirUserId) {
    const byDir = await db
      .select()
      .from(ssoDirectoryLinks)
      .where(and(eq(ssoDirectoryLinks.orgId, orgId), eq(ssoDirectoryLinks.workosDirectoryUserId, dirUserId)))
      .limit(1)
      .get();
    if (byDir) return { userId: byDir.userId, linkId: byDir.id, linkUpdatedAt: byDir.updatedAt };
  }

  if (email) {
    const userRow = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1)
      .get();
    if (userRow) return { userId: userRow.id };
  }

  return null;
}

function extractPrimaryEmail(data: Record<string, any>): string | null {
  if (typeof data.email === "string" && data.email.trim()) {
    return data.email.trim().toLowerCase();
  }
  if (Array.isArray(data.emails)) {
    const primary = data.emails.find((e: any) => e?.primary && typeof e.value === "string") ?? data.emails[0];
    if (primary?.value) return String(primary.value).trim().toLowerCase();
  }
  if (typeof data.username === "string" && data.username.includes("@")) {
    return data.username.trim().toLowerCase();
  }
  return null;
}

function parseEventTimestampMs(data: Record<string, any>, createdAt?: string): number | null {
  const raw = typeof data.updated_at === "string" ? data.updated_at : createdAt;
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export async function handleWorkosWebhook(request: Request, env: CloudflareEnv): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const secret = env.WORKOS_WEBHOOK_SECRET;
  if (!secret) {
    return Response.json({ error: "WorkOS webhook secret not configured" }, { status: 500 });
  }

  // Read raw text before JSON.parse for exact HMAC verification
  const rawBody = await request.text();
  const sigHeader = request.headers.get("WorkOS-Signature");
  const valid = await verifyWorkosWebhookSignature(rawBody, sigHeader, secret);
  if (!valid) {
    return Response.json({ error: "Invalid WorkOS webhook signature" }, { status: 401 });
  }

  let payload: WorkosWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WorkosWebhookPayload;
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (!payload?.id || !payload?.event || !payload?.data) {
    return Response.json({ error: "Malformed WorkOS event payload" }, { status: 400 });
  }

  const db = drizzle(env.DB, { schema });

  // Idempotency: dedupe by WorkOS event id
  const existing = await db
    .select({ id: workosWebhookEvents.id })
    .from(workosWebhookEvents)
    .where(eq(workosWebhookEvents.id, payload.id))
    .limit(1)
    .get();
  if (existing) {
    return Response.json({ ok: true, deduplicated: true });
  }

  const workosOrgId =
    typeof payload.data.organization_id === "string" ? payload.data.organization_id : null;
  const ssoConfig = workosOrgId
    ? await db
        .select()
        .from(ssoConfigs)
        .where(eq(ssoConfigs.workosOrganizationId, workosOrgId))
        .limit(1)
        .get()
    : null;

  const eventUpdatedMs = parseEventTimestampMs(payload.data, payload.created_at);
  const ipAddress = request.headers.get("cf-connecting-ip");
  const userAgent = request.headers.get("user-agent");

  if (ssoConfig) {
    const orgId = ssoConfig.orgId;

    if (payload.event === "dsync.user.deleted") {
      const resolved = await resolveDirectoryUser(db, orgId, payload.data);
      if (resolved && (!resolved.linkUpdatedAt || !eventUpdatedMs || eventUpdatedMs >= resolved.linkUpdatedAt)) {
        await revokeUserOrgAccess(env, {
          orgId,
          userId: resolved.userId,
          reason: "scim:dsync.user.deleted",
          ipAddress,
          userAgent,
        });
      }
    } else if (payload.event === "dsync.user.updated") {
      const state = String(payload.data.state ?? "").toLowerCase();
      const resolved = await resolveDirectoryUser(db, orgId, payload.data);
      if (resolved && (!resolved.linkUpdatedAt || !eventUpdatedMs || eventUpdatedMs >= resolved.linkUpdatedAt)) {
        if (state === "inactive" || state === "suspended") {
          await revokeUserOrgAccess(env, {
            orgId,
            userId: resolved.userId,
            reason: `scim:dsync.user.updated:${state}`,
            ipAddress,
            userAgent,
          });
        } else if (state === "active" && resolved.linkId) {
          const now = Date.now();
          await db
            .update(ssoDirectoryLinks)
            .set({
              status: "active",
              deprovisionedAt: null,
              deprovisionReason: null,
              workosDirectoryUserId: typeof payload.data.id === "string" ? payload.data.id : undefined,
              updatedAt: eventUpdatedMs ?? now,
            })
            .where(eq(ssoDirectoryLinks.id, resolved.linkId));

          const existingMember = await db
            .select({ userId: organizationMembers.userId })
            .from(organizationMembers)
            .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, resolved.userId)))
            .limit(1)
            .get();
          if (!existingMember) {
            await db.insert(organizationMembers).values({
              orgId,
              userId: resolved.userId,
              role: "member",
              joinedAt: now,
            });
            await updateSubscriptionSeats(db, env, orgId);
          }
        }
      }
    } else if (payload.event === "dsync.group.user_removed") {
      const userData = (payload.data.user ?? {}) as Record<string, any>;
      const groupData = (payload.data.group ?? {}) as Record<string, any>;
      const resolved = await resolveDirectoryUser(db, orgId, userData);
      if (resolved) {
        const groupId = typeof groupData.id === "string" ? groupData.id : null;
        const groupName = typeof groupData.name === "string" ? groupData.name : null;
        const rootGroup = ssoConfig.scimRootGroupId;

        if (rootGroup && (groupId === rootGroup || groupName === rootGroup)) {
          await revokeUserOrgAccess(env, {
            orgId,
            userId: resolved.userId,
            reason: `scim:dsync.group.user_removed:root:${rootGroup}`,
            ipAddress,
            userAgent,
          });
        } else if (ssoConfig.scimGroupMapping) {
          try {
            const mapping = JSON.parse(ssoConfig.scimGroupMapping) as Record<string, string>;
            const mappedTeamId =
              (groupId ? mapping[groupId] : undefined) ??
              (groupName ? mapping[groupName] : undefined);
            if (mappedTeamId) {
              await revokeUserTeamAccess(env, {
                orgId,
                teamId: mappedTeamId,
                userId: resolved.userId,
                reason: `scim:dsync.group.user_removed:${groupName ?? groupId}`,
                ipAddress,
                userAgent,
              });
            }
          } catch {
            // Ignore malformed scimGroupMapping JSON
          }
        }
      }
    } else if (
      payload.event === "connection.activated" ||
      payload.event === "connection.deactivated" ||
      payload.event === "dsync.activated"
    ) {
      if (!eventUpdatedMs || eventUpdatedMs >= ssoConfig.updatedAt) {
        const now = eventUpdatedMs ?? Date.now();
        if (payload.event === "connection.activated") {
          await db
            .update(ssoConfigs)
            .set({
              isActive: true,
              workosConnectionId: typeof payload.data.id === "string" ? payload.data.id : ssoConfig.workosConnectionId,
              updatedAt: now,
            })
            .where(eq(ssoConfigs.orgId, orgId));
        } else if (payload.event === "connection.deactivated") {
          await db
            .update(ssoConfigs)
            .set({ isActive: false, updatedAt: now })
            .where(eq(ssoConfigs.orgId, orgId));
        } else if (payload.event === "dsync.activated") {
          await db
            .update(ssoConfigs)
            .set({
              scimEnabled: true,
              workosDirectoryId: typeof payload.data.id === "string" ? payload.data.id : ssoConfig.workosDirectoryId,
              updatedAt: now,
            })
            .where(eq(ssoConfigs.orgId, orgId));
        }
      }
    }
  }

  await db.insert(workosWebhookEvents).values({
    id: payload.id,
    eventType: payload.event,
    workosOrgId,
    eventUpdatedAt: typeof payload.data.updated_at === "string" ? payload.data.updated_at : payload.created_at ?? null,
    processedAt: Date.now(),
  });

  return Response.json({ ok: true });
}
