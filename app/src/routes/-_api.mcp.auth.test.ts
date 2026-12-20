// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, calculateJwkThumbprint } from "jose";
import {
  MCP_PERM_RECALL,
  MCP_PERM_COMMIT,
  MCP_PERM_UPDATE,
  MCP_PERM_DELETE,
  jwks,
  apiTokens,
  oauthAccessTokensV2,
  organizationMembers,
  teamMembers,
} from "~/db/schema";
import {
  validateBearerToken,
  handleMcpRequest,
  mapScopesToPermissions,
} from "./-_api.mcp";
import { hashToken } from "~/server/crypto";

// ─── Mock D1 / Drizzle ────────────────────────────────────────────────────────

type TableState = {
  jwks: Array<{ id: string; publicKey: string }>;
  apiTokens: Array<Record<string, unknown>>;
  oauthAccessTokensV2: Array<Record<string, unknown>>;
  organizationMembers: Array<{ orgId: string; userId: string }>;
  teamMembers: Array<{ teamId: string; userId: string }>;
};

let dbState: TableState;

function makeSelectChain(table: unknown) {
  let rows: Array<Record<string, unknown>> = [];
  if (table === jwks) rows = dbState.jwks as Array<Record<string, unknown>>;
  else if (table === apiTokens) rows = dbState.apiTokens;
  else if (table === oauthAccessTokensV2) rows = dbState.oauthAccessTokensV2;
  else if (table === organizationMembers) rows = dbState.organizationMembers as Array<Record<string, unknown>>;
  else if (table === teamMembers) rows = dbState.teamMembers as Array<Record<string, unknown>>;

  return {
    from: (t: unknown) => makeSelectChain(t),
    where: () => ({
      all: async () => rows,
      limit: () => ({ all: async () => rows.slice(0, 1) }),
    }),
    all: async () => rows,
  };
}

vi.mock("drizzle-orm/d1", () => ({
  drizzle: vi.fn(() => ({
    select: () => makeSelectChain(null),
    update: () => ({
      set: () => ({
        where: () => ({
          run: async () => ({}),
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        run: async () => ({}),
      }),
    }),
  })),
}));

const BASE_URL = "https://locker.example.com";

function makeEnv(): any {
  return {
    BETTER_AUTH_URL: BASE_URL,
    BETTER_AUTH_SECRET: "test-secret",
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ count: 1 }),
        }),
      }),
    },
  };
}

describe("MCP OAuth 2.1 Audience, Passthrough & Bitmask Enforcement", () => {
  let privateKey: CryptoKey;
  let publicJwkJson: string;
  const kid = "test-kid-1";

  beforeEach(async () => {
    const kp = await generateKeyPair("RS256");
    privateKey = kp.privateKey;
    const pubJwk = await exportJWK(kp.publicKey);
    pubJwk.kid = kid;
    pubJwk.alg = "RS256";
    publicJwkJson = JSON.stringify(pubJwk);

    dbState = {
      jwks: [{ id: kid, publicKey: publicJwkJson }],
      apiTokens: [],
      oauthAccessTokensV2: [],
      organizationMembers: [],
      teamMembers: [],
    };
  });

  async function signMcpJwt(claims: {
    iss?: string;
    aud?: string | string[];
    sub?: string;
    scope?: string;
    cnf?: { jkt: string };
    key?: CryptoKey;
  }): Promise<string> {
    const builder = new SignJWT({
      ...(claims.scope !== undefined ? { scope: claims.scope } : {}),
      ...(claims.cnf !== undefined ? { cnf: claims.cnf } : {}),
    })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuedAt()
      .setExpirationTime("10m");

    if (claims.iss !== undefined) builder.setIssuer(claims.iss);
    if (claims.aud !== undefined) builder.setAudience(claims.aud);
    if (claims.sub !== undefined) builder.setSubject(claims.sub);

    return builder.sign(claims.key ?? privateKey);
  }

  describe("RFC 8707 Token Audience Validation", () => {
    it("accepts a JWT whose aud matches ${BETTER_AUTH_URL}/api/mcp", async () => {
      const jwt = await signMcpJwt({
        iss: BASE_URL,
        aud: `${BASE_URL}/api/mcp`,
        sub: "user-1",
        scope: "openid openid:mcp:recall",
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });

      const claims = await validateBearerToken(req, makeEnv());
      expect(claims).not.toBeNull();
      expect(claims?.userId).toBe("user-1");
      expect(claims?.permissions).toBe(MCP_PERM_RECALL);
    });

    it("rejects a JWT with missing aud claim", async () => {
      const jwt = await signMcpJwt({
        iss: BASE_URL,
        sub: "user-1",
        scope: "openid:mcp:recall",
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });

      const claims = await validateBearerToken(req, makeEnv());
      expect(claims).toBeNull();
    });

    it("rejects a JWT bound to the root URL instead of /api/mcp", async () => {
      const jwt = await signMcpJwt({
        iss: BASE_URL,
        aud: BASE_URL,
        sub: "user-1",
        scope: "openid:mcp:recall",
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });

      const claims = await validateBearerToken(req, makeEnv());
      expect(claims).toBeNull();
    });

    it("rejects a JWT bound to a foreign audience", async () => {
      const jwt = await signMcpJwt({
        iss: BASE_URL,
        aud: "https://evil.example.com/api/mcp",
        sub: "user-1",
        scope: "openid:mcp:recall",
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });

      const claims = await validateBearerToken(req, makeEnv());
      expect(claims).toBeNull();
    });

    it("enforces RFC 8707 resource binding on opaque OAuth tokens", async () => {
      dbState.oauthAccessTokensV2 = [
        {
          id: "oat-1",
          token: "opaque-valid-token",
          userId: "user-1",
          expiresAt: new Date(Date.now() + 60_000),
          revoked: null,
          resources: JSON.stringify([`${BASE_URL}/api/mcp`]),
          scopes: JSON.stringify(["openid:mcp:recall", "openid:mcp:commit"]),
          confirmation: null,
        },
      ];

      const okReq = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: "Bearer opaque-valid-token" },
      });
      const okClaims = await validateBearerToken(okReq, makeEnv());
      expect(okClaims).not.toBeNull();
      expect(okClaims?.permissions).toBe(MCP_PERM_RECALL | MCP_PERM_COMMIT);

      // Missing/foreign resource must be rejected
      dbState.oauthAccessTokensV2[0].resources = JSON.stringify(["https://other.example.com"]);
      const badClaims = await validateBearerToken(okReq, makeEnv());
      expect(badClaims).toBeNull();
    });
  });

  describe("Rejected Token Passthrough & DPoP Binding", () => {
    it("rejects upstream/third-party JWTs signed by an untrusted key or issuer with 401 + RFC 9728 WWW-Authenticate", async () => {
      const rogue = await generateKeyPair("RS256");
      const rogueJwt = await signMcpJwt({
        iss: "https://accounts.google.com",
        aud: `${BASE_URL}/api/mcp`,
        sub: "user-1",
        scope: "openid:mcp:recall",
        key: rogue.privateKey,
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rogueJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });

      const res = await handleMcpRequest(req, makeEnv());
      expect(res.status).toBe(401);
      const wwwAuth = res.headers.get("WWW-Authenticate") ?? "";
      expect(wwwAuth).toContain(`resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource"`);
    });

    it("rejects revoked opaque OAuth tokens", async () => {
      dbState.oauthAccessTokensV2 = [
        {
          id: "oat-revoked",
          token: "opaque-revoked",
          userId: "user-1",
          expiresAt: new Date(Date.now() + 60_000),
          revoked: new Date(),
          resources: JSON.stringify([`${BASE_URL}/api/mcp`]),
          scopes: JSON.stringify(["openid:mcp:recall"]),
          confirmation: null,
        },
      ];

      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: "Bearer opaque-revoked" },
      });
      expect(await validateBearerToken(req, makeEnv())).toBeNull();
    });

    it("rejects DPoP-bound JWTs when the DPoP proof header is missing", async () => {
      const jwt = await signMcpJwt({
        iss: BASE_URL,
        aud: `${BASE_URL}/api/mcp`,
        sub: "user-1",
        scope: "openid:mcp:recall",
        cnf: { jkt: "thumbprint-123" },
      });
      const req = new Request(`${BASE_URL}/api/mcp`, {
        headers: { Authorization: `Bearer ${jwt}` },
      });

      expect(await validateBearerToken(req, makeEnv())).toBeNull();
    });

    it("accepts a valid DPoP-bound JWT with matching DPoP proof and rejects replay", async () => {
      const dpopKp = await generateKeyPair("ES256");
      const dpopPubJwk = await exportJWK(dpopKp.publicKey);
      const jkt = await calculateJwkThumbprint(dpopPubJwk);

      const jwt = await signMcpJwt({
        iss: BASE_URL,
        aud: `${BASE_URL}/api/mcp`,
        sub: "user-1",
        scope: "openid:mcp:recall",
        cnf: { jkt },
      });

      const athBytes = new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(jwt)),
      );
      const ath = Buffer.from(athBytes).toString("base64url");

      const dpopProof = await new SignJWT({
        htm: "POST",
        htu: `${BASE_URL}/api/mcp`,
        ath,
        jti: "unique-dpop-jti-1",
      })
        .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk: dpopPubJwk })
        .setIssuedAt()
        .sign(dpopKp.privateKey);

      const makeDpopReq = () =>
        new Request(`${BASE_URL}/api/mcp`, {
          method: "POST",
          headers: {
            Authorization: `DPoP ${jwt}`,
            DPoP: dpopProof,
          },
        });

      const claims = await validateBearerToken(makeDpopReq(), makeEnv());
      expect(claims).not.toBeNull();
      expect(claims?.userId).toBe("user-1");

      // Replaying the exact same DPoP proof jti must be rejected
      expect(await validateBearerToken(makeDpopReq(), makeEnv())).toBeNull();
    });
  });

  describe("Bitmask Scope Enforcement", () => {
    it("maps OAuth MCP scopes strictly to their corresponding permission bits", () => {
      expect(mapScopesToPermissions(["openid", "profile", "offline_access"])).toBe(0);
      expect(mapScopesToPermissions(["openid:mcp:recall"])).toBe(MCP_PERM_RECALL);
      expect(mapScopesToPermissions(["openid:mcp:recall", "openid:mcp:commit"])).toBe(
        MCP_PERM_RECALL | MCP_PERM_COMMIT,
      );
      expect(
        mapScopesToPermissions([
          "openid:mcp:recall",
          "openid:mcp:commit",
          "openid:mcp:update",
          "openid:mcp:delete",
        ]),
      ).toBe(MCP_PERM_RECALL | MCP_PERM_COMMIT | MCP_PERM_UPDATE | MCP_PERM_DELETE);
    });

    it("enforces bitmask permissions on lkr_ CI/Service tokens in tools/list and tools/call", async () => {
      const idHex = "0123456789abcdef0123456789abcdef";
      const uuid = "01234567-89ab-cdef-0123-456789abcdef";
      const rawToken = `lkr_${idHex}_fedcba9876543210fedcba9876543210`;
      const tokenHash = await hashToken(rawToken);

      dbState.apiTokens = [
        {
          id: uuid,
          userId: "ci-user-1",
          tokenHash,
          permissions: MCP_PERM_RECALL, // recall-only CI/Service token
          scopeType: "personal",
          scopeId: null,
          scopes: null,
          tokenType: "agent",
          agentPolicy: null,
          expiresAt: null,
        },
      ];

      // 1. tools/list only exposes recall/read tools, not commit/update/delete
      const listReq = new Request(`${BASE_URL}/api/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const listRes = await handleMcpRequest(listReq, makeEnv());
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
      const toolNames = listJson.result.tools.map((t) => t.name);
      expect(toolNames).toContain("recall_context");
      expect(toolNames).not.toContain("commit_memory");
      expect(toolNames).not.toContain("update_memory");
      expect(toolNames).not.toContain("delete_memory");

      // 2. tools/call for commit_memory is rejected due to missing MCP_PERM_COMMIT bit
      const callReq = new Request(`${BASE_URL}/api/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "commit_memory",
            arguments: { fact: "Should be rejected" },
          },
        }),
      });
      const callRes = await handleMcpRequest(callReq, makeEnv());
      const callJson = (await callRes.json()) as { error?: { code: number; message: string } };
      expect(callJson.error).toBeDefined();
      expect(callJson.error?.message.toLowerCase()).toMatch(/permission|forbidden/);
    });
  });
});
