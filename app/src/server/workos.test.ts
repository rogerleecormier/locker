import { describe, it, expect, beforeEach } from "vitest";
import { drizzle } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import * as schema from "~/db/schema";
import {
  accounts,
  apiTokens,
  controlAuditLogs,
  oauthAccessTokensV2,
  oauthRefreshTokens,
  organizationMembers,
  sessions,
  ssoDirectoryLinks,
  teamMembers,
  users,
} from "~/db/controlSchema";
import { jitAccessRequests } from "~/db/schema";
import {
  handleWorkosWebhook,
  resolveWorkosOrgByEmail,
  verifyWorkosWebhookSignature,
} from "~/server/workos";
import { linkWorkosProfileToUserAndOrg } from "~/server/workosSsoPlugin";
import { validateBearerToken } from "~/routes/-_api.mcp";
import type { CloudflareEnv } from "~/types/cloudflare";

const TEST_DDL = `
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
CREATE TABLE session (
  id TEXT PRIMARY KEY,
  expiresAt INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  revokedAt INTEGER
);
CREATE TABLE account (
  id TEXT PRIMARY KEY,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt INTEGER,
  refreshTokenExpiresAt INTEGER,
  scope TEXT,
  password TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE TABLE oauthAccessTokenV2 (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  clientId TEXT NOT NULL,
  sessionId TEXT,
  userId TEXT REFERENCES user(id) ON DELETE CASCADE,
  referenceId TEXT,
  authorizationCodeId TEXT,
  resources TEXT,
  requestedUserInfoClaims TEXT,
  refreshId TEXT,
  expiresAt INTEGER NOT NULL,
  createdAt INTEGER,
  revoked INTEGER,
  confirmation TEXT,
  scopes TEXT NOT NULL
);
CREATE TABLE oauthRefreshToken (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  clientId TEXT NOT NULL,
  sessionId TEXT,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  referenceId TEXT,
  authorizationCodeId TEXT,
  resources TEXT,
  requestedUserInfoClaims TEXT,
  expiresAt INTEGER NOT NULL,
  createdAt INTEGER,
  revoked INTEGER,
  rotatedAt INTEGER,
  rotationReplayResponse TEXT,
  rotationReplayExpiresAt INTEGER,
  authTime INTEGER,
  confirmation TEXT,
  scopes TEXT NOT NULL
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
  orgId TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joinedAt INTEGER NOT NULL
);
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  orgId TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
CREATE TABLE team_members (
  teamId TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member'
);
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tokenHash TEXT NOT NULL UNIQUE,
  token_prefix TEXT,
  permissions INTEGER NOT NULL DEFAULT 3,
  scopeType TEXT NOT NULL DEFAULT 'personal',
  scopeId TEXT,
  scopes TEXT,
  tokenType TEXT NOT NULL DEFAULT 'human',
  agentPolicy TEXT,
  createdAt INTEGER NOT NULL,
  expiresAt INTEGER,
  lastUsedAt INTEGER
);
CREATE TABLE jit_access_requests (
  id TEXT PRIMARY KEY,
  tokenId TEXT NOT NULL,
  userId TEXT NOT NULL,
  mcpMethod TEXT NOT NULL,
  mcpArgs TEXT NOT NULL,
  blockedMemoryIds TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  jitTokenHash TEXT,
  jitExpiresAt INTEGER,
  agentTokenMetadata TEXT,
  createdAt INTEGER NOT NULL,
  reviewedAt INTEGER,
  reviewedBy TEXT,
  reviewNotes TEXT
);
CREATE TABLE sso_configs (
  id TEXT PRIMARY KEY,
  orgId TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  idpEntityId TEXT,
  idpSsoUrl TEXT,
  idpCert TEXT,
  spEntityId TEXT,
  issuerUrl TEXT,
  clientId TEXT,
  clientSecret TEXT,
  attributeMap TEXT,
  workos_organization_id TEXT,
  workos_connection_id TEXT,
  workos_directory_id TEXT,
  scim_enabled INTEGER NOT NULL DEFAULT 0,
  scim_root_group_id TEXT,
  scim_group_mapping TEXT,
  isActive INTEGER NOT NULL DEFAULT 0,
  enforced INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE TABLE sso_domains (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE sso_directory_links (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  idp_id TEXT NOT NULL,
  workos_directory_user_id TEXT,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  deprovisioned_at INTEGER,
  deprovision_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_sso_dir_links_org_idp ON sso_directory_links(org_id, idp_id);
CREATE TABLE workos_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  workos_org_id TEXT,
  event_updated_at TEXT,
  processed_at INTEGER NOT NULL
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

function createInMemoryD1() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(TEST_DDL);

  const makeStmt = (sqlText: string, params: unknown[] = []) => ({
    bind: (...bound: unknown[]) => makeStmt(sqlText, bound),
    all: async () => {
      const rows = sqlite.prepare(sqlText).all(...params);
      return { results: rows, success: true, meta: {} };
    },
    first: async () => {
      const row = sqlite.prepare(sqlText).get(...params);
      return row ?? null;
    },
    raw: async () => {
      const rows = sqlite.prepare(sqlText).all(...params) as Array<Record<string, unknown>>;
      return rows.map((r) => Object.values(r));
    },
    run: async () => {
      const info = sqlite.prepare(sqlText).run(...params);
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
  } as unknown as D1Database & { sqlite: any };
}

async function signWorkosPayload(rawBody: string, secret: string, timestampMs = Date.now()): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`${timestampMs}.${rawBody}`));
  const hex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${timestampMs}, v1=${hex}`;
}

describe("WorkOS Enterprise SSO & SCIM Directory Sync", () => {
  let d1: ReturnType<typeof createInMemoryD1>;
  let env: CloudflareEnv;
  const WEBHOOK_SECRET = "whsec_test_secret_123";

  beforeEach(() => {
    d1 = createInMemoryD1();
    env = {
      DB: d1,
      ENCRYPTION_KEY: "test-enc-key",
      BETTER_AUTH_SECRET: "test-auth-secret",
      BETTER_AUTH_URL: "https://locker.example.com",
      WORKOS_WEBHOOK_SECRET: WEBHOOK_SECRET,
      WORKOS_API_KEY: "sk_test_workos",
      WORKOS_CLIENT_ID: "client_test_workos",
    } as unknown as CloudflareEnv;

    const now = Date.now();
    // Seed Scale (business), Enterprise, and Free orgs
    d1.sqlite.exec(`
      INSERT INTO organizations (id, name, plan, createdAt) VALUES
        ('org-scale', 'Acme Scale', 'scale', ${now}),
        ('org-ent', 'Globex Ent', 'enterprise', ${now}),
        ('org-free', 'Free Org', 'free', ${now});

      INSERT INTO sso_configs (id, orgId, provider, workos_organization_id, scim_enabled, scim_root_group_id, scim_group_mapping, isActive, enforced, createdAt, updatedAt) VALUES
        ('sso-scale', 'org-scale', 'workos', 'worg_scale', 1, 'grp_root', '{"grp_alpha":"team-alpha","grp_beta":"team-beta"}', 1, 1, ${now}, ${now}),
        ('sso-ent', 'org-ent', 'workos', 'worg_ent', 1, NULL, NULL, 1, 0, ${now}, ${now}),
        ('sso-free', 'org-free', 'workos', 'worg_free', 0, NULL, NULL, 1, 0, ${now}, ${now});

      INSERT INTO sso_domains (id, org_id, domain, verified, created_at, updated_at) VALUES
        ('dom-1', 'org-scale', 'acme.com', 1, ${now}, ${now}),
        ('dom-2', 'org-scale', 'unverified.acme.com', 0, ${now}, ${now}),
        ('dom-3', 'org-ent', 'globex.io', 1, ${now}, ${now}),
        ('dom-4', 'org-free', 'free.org', 1, ${now}, ${now});

      INSERT INTO teams (id, orgId, name, createdAt) VALUES
        ('team-alpha', 'org-scale', 'Alpha Client Vault', ${now}),
        ('team-beta', 'org-scale', 'Beta Client Vault', ${now});
    `);
  });

  describe("Domain Matching", () => {
    it("resolves verified domains for Scale (business) and Enterprise orgs", async () => {
      const db = drizzle(d1, { schema });

      const scaleRes = await resolveWorkosOrgByEmail(db, "Contractor@ACME.COM");
      expect(scaleRes).toEqual({
        orgId: "org-scale",
        orgName: "Acme Scale",
        workosOrganizationId: "worg_scale",
        workosConnectionId: null,
        enforced: true,
      });

      const entRes = await resolveWorkosOrgByEmail(db, "admin@globex.io");
      expect(entRes?.orgId).toBe("org-ent");
      expect(entRes?.enforced).toBe(false);
    });

    it("returns null for unverified domains, free-tier orgs, and malformed emails", async () => {
      const db = drizzle(d1, { schema });
      expect(await resolveWorkosOrgByEmail(db, "user@unverified.acme.com")).toBeNull();
      expect(await resolveWorkosOrgByEmail(db, "user@free.org")).toBeNull();
      expect(await resolveWorkosOrgByEmail(db, "not-an-email")).toBeNull();
    });
  });

  describe("Account Linking & Reactivation", () => {
    it("provisions new user, links WorkOS idp_id, and creates org membership", async () => {
      const db = drizzle(d1, { schema });
      const { user, isNewUser } = await linkWorkosProfileToUserAndOrg(db, {
        orgId: "org-scale",
        profile: {
          id: "prof_01",
          idp_id: "idp_sub_123",
          email: "alice@acme.com",
          first_name: "Alice",
          last_name: "Contractor",
          organization_id: "worg_scale",
          connection_id: "conn_01",
        },
      });

      expect(isNewUser).toBe(true);
      expect(user.email).toBe("alice@acme.com");
      expect(user.emailVerified).toBe(true);

      const acct = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.providerId, "workos"), eq(accounts.accountId, "idp_sub_123")))
        .get();
      expect(acct?.userId).toBe(user.id);

      const member = await db
        .select()
        .from(organizationMembers)
        .where(and(eq(organizationMembers.orgId, "org-scale"), eq(organizationMembers.userId, user.id)))
        .get();
      expect(member?.role).toBe("member");
    });

    it("links existing user by email preserving owner role and reactivates inactive directory links", async () => {
      const db = drizzle(d1, { schema });
      const now = Date.now();
      await db.insert(users).values({
        id: "user-owner",
        name: "Bob Owner",
        email: "bob@acme.com",
        emailVerified: true,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      });
      await db.insert(organizationMembers).values({
        orgId: "org-scale",
        userId: "user-owner",
        role: "owner",
        joinedAt: now,
      });
      await db.insert(ssoDirectoryLinks).values({
        id: "link-bob",
        orgId: "org-scale",
        userId: "user-owner",
        idpId: "idp_bob",
        email: "bob@acme.com",
        status: "inactive",
        deprovisionedAt: now - 10000,
        deprovisionReason: "scim:dsync.user.deleted",
        createdAt: now - 20000,
        updatedAt: now - 10000,
      });

      const { user, isNewUser } = await linkWorkosProfileToUserAndOrg(db, {
        orgId: "org-scale",
        profile: {
          id: "prof_bob",
          idp_id: "idp_bob",
          email: "bob@acme.com",
          organization_id: "worg_scale",
          connection_id: "conn_01",
        },
      });

      expect(isNewUser).toBe(false);
      expect(user.id).toBe("user-owner");

      const member = await db
        .select()
        .from(organizationMembers)
        .where(and(eq(organizationMembers.orgId, "org-scale"), eq(organizationMembers.userId, "user-owner")))
        .get();
      expect(member?.role).toBe("owner");

      const link = await db.select().from(ssoDirectoryLinks).where(eq(ssoDirectoryLinks.id, "link-bob")).get();
      expect(link?.status).toBe("active");
      expect(link?.deprovisionedAt).toBeNull();
    });
  });

  describe("Webhook Signature Verification", () => {
    it("accepts valid WorkOS-Signature within 180s and rejects tampered/expired signatures", async () => {
      const body = JSON.stringify({ id: "evt_1", event: "dsync.user.deleted", data: {} });
      const now = Date.now();
      const validHeader = await signWorkosPayload(body, WEBHOOK_SECRET, now);

      expect(await verifyWorkosWebhookSignature(body, validHeader, WEBHOOK_SECRET, now)).toBe(true);
      expect(await verifyWorkosWebhookSignature(`${body} `, validHeader, WEBHOOK_SECRET, now)).toBe(false);
      expect(await verifyWorkosWebhookSignature(body, validHeader, "wrong_secret", now)).toBe(false);

      const expiredHeader = await signWorkosPayload(body, WEBHOOK_SECRET, now - 181_000);
      expect(await verifyWorkosWebhookSignature(body, expiredHeader, WEBHOOK_SECRET, now)).toBe(false);
    });
  });

  describe("SCIM Deprovisioning & Immediate MCP Token Revocation", () => {
    function seedActiveContractor() {
      const now = Date.now();
      d1.sqlite.exec(`
        INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES
          ('usr-c1', 'Contractor One', 'c1@acme.com', 1, ${now}, ${now});
        INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES
          ('sess-1', ${now + 3600_000}, 'tok-sess-1', ${now}, ${now}, 'usr-c1');
        INSERT INTO oauthAccessTokenV2 (id, token, clientId, sessionId, userId, resources, expiresAt, scopes) VALUES
          ('oat-1', 'mcp_access_1', 'claude-client', 'sess-1', 'usr-c1', '["https://locker.example.com/api/mcp"]', ${now + 3600_000}, 'openid openid:mcp:recall');
        INSERT INTO oauthRefreshToken (id, token, clientId, sessionId, userId, expiresAt, scopes) VALUES
          ('ort-1', 'mcp_refresh_1', 'claude-client', 'sess-1', 'usr-c1', ${now + 86400_000}, 'openid offline_access');
        INSERT INTO organization_members (orgId, userId, role, joinedAt) VALUES
          ('org-scale', 'usr-c1', 'member', ${now});
        INSERT INTO team_members (teamId, userId, role) VALUES
          ('team-alpha', 'usr-c1', 'member'),
          ('team-beta', 'usr-c1', 'member');
        INSERT INTO api_tokens (id, userId, name, tokenHash, scopeType, scopeId, createdAt) VALUES
          ('api-org', 'usr-c1', 'Org CLI', 'hash_org', 'organization', 'org-scale', ${now}),
          ('api-alpha', 'usr-c1', 'Alpha CLI', 'hash_alpha', 'team', 'team-alpha', ${now}),
          ('api-beta', 'usr-c1', 'Beta CLI', 'hash_beta', 'team', 'team-beta', ${now});
        INSERT INTO jit_access_requests (id, tokenId, userId, mcpMethod, mcpArgs, blockedMemoryIds, status, jitTokenHash, jitExpiresAt, createdAt) VALUES
          ('jit-1', 'api-alpha', 'usr-c1', 'recall_context', '{}', '[]', 'approved', 'jit_hash_1', ${now + 900_000}, ${now});
        INSERT INTO sso_directory_links (id, org_id, user_id, idp_id, workos_directory_user_id, email, status, created_at, updated_at) VALUES
          ('link-c1', 'org-scale', 'usr-c1', 'idp_c1', 'dir_usr_c1', 'c1@acme.com', 'active', ${now - 5000}, ${now - 5000});
      `);
    }

    it("revokes sessions, MCP OAuth tokens, JIT grants, and vault permissions on dsync.user.updated (suspended) without deleting user", async () => {
      seedActiveContractor();
      const db = drizzle(d1, { schema });

      const payload = {
        id: "evt_suspend_1",
        event: "dsync.user.updated",
        data: {
          id: "dir_usr_c1",
          idp_id: "idp_c1",
          organization_id: "worg_scale",
          email: "c1@acme.com",
          state: "suspended",
          updated_at: new Date().toISOString(),
        },
      };
      const rawBody = JSON.stringify(payload);
      const sig = await signWorkosPayload(rawBody, WEBHOOK_SECRET);
      const req = new Request("https://locker.example.com/api/webhooks/workos", {
        method: "POST",
        headers: { "Content-Type": "application/json", "WorkOS-Signature": sig },
        body: rawBody,
      });

      const res = await handleWorkosWebhook(req, env);
      expect(res.status).toBe(200);

      // User record preserved, directory link marked inactive
      const userRow = await db.select().from(users).where(eq(users.id, "usr-c1")).get();
      expect(userRow).toBeDefined();
      const linkRow = await db.select().from(ssoDirectoryLinks).where(eq(ssoDirectoryLinks.id, "link-c1")).get();
      expect(linkRow?.status).toBe("inactive");
      expect(linkRow?.deprovisionReason).toBe("scim:dsync.user.updated:suspended");

      // Sessions, OAuth MCP tokens, JIT grants, memberships, and org/team API tokens revoked
      expect(await db.select().from(sessions).where(eq(sessions.userId, "usr-c1")).all()).toHaveLength(0);
      const accessTok = await db.select().from(oauthAccessTokensV2).where(eq(oauthAccessTokensV2.id, "oat-1")).get();
      expect(accessTok?.revoked).toBeTruthy();
      const refreshTok = await db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.id, "ort-1")).get();
      expect(refreshTok?.revoked).toBeTruthy();
      expect(await db.select().from(organizationMembers).where(eq(organizationMembers.userId, "usr-c1")).all()).toHaveLength(0);
      expect(await db.select().from(teamMembers).where(eq(teamMembers.userId, "usr-c1")).all()).toHaveLength(0);
      expect(await db.select().from(apiTokens).where(eq(apiTokens.userId, "usr-c1")).all()).toHaveLength(0);
      const jit = await db.select().from(jitAccessRequests).where(eq(jitAccessRequests.id, "jit-1")).get();
      expect(jit?.status).toBe("denied");
      expect(jit?.jitTokenHash).toBeNull();

      // MCP validateBearerToken immediately rejects the revoked token
      const mcpReq = new Request("https://locker.example.com/api/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer mcp_access_1" },
      });
      expect(await validateBearerToken(mcpReq, env)).toBeNull();

      // Audit log recorded
      const audits = await db.select().from(controlAuditLogs).where(eq(controlAuditLogs.orgId, "org-scale")).all();
      expect(audits.some((a) => a.action === "scim_user_deprovisioned")).toBe(true);

      // Idempotency: replaying same event id returns deduplicated: true
      const replayRes = await handleWorkosWebhook(
        new Request("https://locker.example.com/api/webhooks/workos", {
          method: "POST",
          headers: { "Content-Type": "application/json", "WorkOS-Signature": sig },
          body: rawBody,
        }),
        env,
      );
      expect(await replayRes.json()).toEqual({ ok: true, deduplicated: true });
    });

    it("removes only the mapped team + JIT grant on dsync.group.user_removed and immediately blocks MCP team vault access", async () => {
      seedActiveContractor();
      const db = drizzle(d1, { schema });

      // Before removal, OAuth MCP token has both team-alpha and team-beta
      const beforeClaims = await validateBearerToken(
        new Request("https://locker.example.com/api/mcp", {
          method: "POST",
          headers: { Authorization: "Bearer mcp_access_1" },
        }),
        env,
      );
      expect(beforeClaims?.accessibleScopes.some((s) => s.type === "team" && s.id === "team-alpha")).toBe(true);
      expect(beforeClaims?.accessibleScopes.some((s) => s.type === "team" && s.id === "team-beta")).toBe(true);

      // Remove from grp_alpha (mapped to team-alpha, NOT root group)
      const payload = {
        id: "evt_grp_rem_1",
        event: "dsync.group.user_removed",
        data: {
          organization_id: "worg_scale",
          group: { id: "grp_alpha", name: "Alpha" },
          user: { id: "dir_usr_c1", idp_id: "idp_c1", email: "c1@acme.com" },
        },
      };
      const rawBody = JSON.stringify(payload);
      const sig = await signWorkosPayload(rawBody, WEBHOOK_SECRET);
      const res = await handleWorkosWebhook(
        new Request("https://locker.example.com/api/webhooks/workos", {
          method: "POST",
          headers: { "Content-Type": "application/json", "WorkOS-Signature": sig },
          body: rawBody,
        }),
        env,
      );
      expect(res.status).toBe(200);

      // Org membership & team-beta remain intact, team-alpha & JIT grant are revoked
      expect(await db.select().from(organizationMembers).where(eq(organizationMembers.userId, "usr-c1")).all()).toHaveLength(1);
      const remainingTeams = await db.select().from(teamMembers).where(eq(teamMembers.userId, "usr-c1")).all();
      expect(remainingTeams.map((t) => t.teamId)).toEqual(["team-beta"]);
      const jit = await db.select().from(jitAccessRequests).where(eq(jitAccessRequests.id, "jit-1")).get();
      expect(jit?.status).toBe("denied");

      // MCP token immediately loses access to team-alpha without waiting for expiry
      const afterClaims = await validateBearerToken(
        new Request("https://locker.example.com/api/mcp", {
          method: "POST",
          headers: { Authorization: "Bearer mcp_access_1" },
        }),
        env,
      );
      expect(afterClaims?.accessibleScopes.some((s) => s.type === "team" && s.id === "team-alpha")).toBe(false);
      expect(afterClaims?.accessibleScopes.some((s) => s.type === "team" && s.id === "team-beta")).toBe(true);
    });

    it("triggers full org revocation on dsync.group.user_removed when group matches scimRootGroupId", async () => {
      seedActiveContractor();
      const db = drizzle(d1, { schema });

      const payload = {
        id: "evt_grp_root_1",
        event: "dsync.group.user_removed",
        data: {
          organization_id: "worg_scale",
          group: { id: "grp_root", name: "Locker Root" },
          user: { id: "dir_usr_c1", idp_id: "idp_c1", email: "c1@acme.com" },
        },
      };
      const rawBody = JSON.stringify(payload);
      const sig = await signWorkosPayload(rawBody, WEBHOOK_SECRET);
      const res = await handleWorkosWebhook(
        new Request("https://locker.example.com/api/webhooks/workos", {
          method: "POST",
          headers: { "Content-Type": "application/json", "WorkOS-Signature": sig },
          body: rawBody,
        }),
        env,
      );
      expect(res.status).toBe(200);

      expect(await db.select().from(organizationMembers).where(eq(organizationMembers.userId, "usr-c1")).all()).toHaveLength(0);
      expect(await db.select().from(sessions).where(eq(sessions.userId, "usr-c1")).all()).toHaveLength(0);
      const accessTok = await db.select().from(oauthAccessTokensV2).where(eq(oauthAccessTokensV2.id, "oat-1")).get();
      expect(accessTok?.revoked).toBeTruthy();
    });
  });
});
