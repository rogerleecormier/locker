import { describe, it, expect, vi } from "vitest";
import { resolveTenantDb, getTenantIdForContext } from "~/server/tenantDb";
import {
  tenantVectorNamespace,
  truncateUtf8,
  sanitizeVectorMetadata,
  scopedVectorQuery,
  scopedVectorUpsert,
  VECTORIZE_MAX_METADATA_BYTES,
} from "~/server/vectorizeTenant";
import type { CloudflareEnv } from "~/types/cloudflare";

function createMockD1(rowsBySqlMatch: Array<{ match: string; rows: unknown[] }>) {
  const executed: Array<{ sql: string; params: unknown[] }> = [];
  const makeStatement = (sqlText: string, params: unknown[] = []) => ({
    bind: (...bound: unknown[]) => makeStatement(sqlText, bound),
    all: async () => {
      executed.push({ sql: sqlText, params });
      const found = rowsBySqlMatch.find((r) => sqlText.includes(r.match));
      return { results: found ? found.rows : [], success: true, meta: {} };
    },
    first: async () => {
      executed.push({ sql: sqlText, params });
      const found = rowsBySqlMatch.find((r) => sqlText.includes(r.match));
      return found?.rows[0] ?? null;
    },
    raw: async () => {
      executed.push({ sql: sqlText, params });
      const found = rowsBySqlMatch.find((r) => sqlText.includes(r.match));
      return (found?.rows ?? []).map((row) => Object.values(row as Record<string, unknown>));
    },
    run: async () => {
      executed.push({ sql: sqlText, params });
      return { success: true, meta: { changes: 1 } };
    },
  });

  return {
    executed,
    prepare: (sqlText: string) => makeStatement(sqlText),
    batch: async (stmts: Array<{ all: () => Promise<unknown> }>) => Promise.all(stmts.map((s) => s.all())),
    exec: async () => ({ count: 0, duration: 0 }),
  };
}

function createMockKv(initial: Record<string, unknown> = {}) {
  const store = new Map<string, string>(
    Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]),
  );
  return {
    get: vi.fn(async (key: string, type?: string) => {
      const val = store.get(key) ?? null;
      if (val === null) return null;
      return type === "json" ? JSON.parse(val) : val;
    }),
    put: vi.fn(async (key: string, val: string) => {
      store.set(key, val);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

describe("Tenant DB Resolver & Vectorize Namespace Isolation", () => {
  it("routes Org A and Org B to distinct physical D1 bindings and Vectorize namespaces", async () => {
    const orgA = "11111111-1111-1111-1111-111111111111";
    const orgB = "22222222-2222-2222-2222-222222222222";
    const userId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

    const d1Control = createMockD1([
      { match: "organization_members", rows: [{ role: "admin" }] },
    ]);
    const d1OrgA = createMockD1([]);
    const d1OrgB = createMockD1([]);

    const kv = createMockKv({
      [`tenant_route:org:${orgA}`]: {
        tenantId: `org:${orgA}`,
        databaseId: "db-a",
        databaseName: "locker-org-a",
        shardWorkerId: "d1-shard-01",
        serviceBinding: "D1_SHARD_01",
        bindingName: "T_ORG_A",
        schemaVersion: 1,
      },
      [`tenant_route:org:${orgB}`]: {
        tenantId: `org:${orgB}`,
        databaseId: "db-b",
        databaseName: "locker-org-b",
        shardWorkerId: "d1-shard-01",
        serviceBinding: "D1_SHARD_01",
        bindingName: "T_ORG_B",
        schemaVersion: 1,
      },
    });

    const env = {
      DB: d1Control as any,
      CONTROL_DB: d1Control as any,
      T_ORG_A: d1OrgA as any,
      T_ORG_B: d1OrgB as any,
      SESSION_KV: kv as any,
    } as unknown as CloudflareEnv;

    const handleA = await resolveTenantDb(env, userId, orgA);
    const handleB = await resolveTenantDb(env, userId, orgB);

    expect(handleA.tenantId).toBe(`org:${orgA}`);
    expect(handleB.tenantId).toBe(`org:${orgB}`);
    expect(handleA.d1).toBe(d1OrgA);
    expect(handleB.d1).toBe(d1OrgB);
    expect(handleA.d1).not.toBe(handleB.d1);
    expect(handleA.vectorNamespace).toBe(`org_${orgA}`);
    expect(handleB.vectorNamespace).toBe(`org_${orgB}`);
    expect(handleA.vectorNamespace).not.toBe(handleB.vectorNamespace);
  });

  it("rejects non-member access to another org with 403", async () => {
    const d1Control = createMockD1([
      { match: "organization_members", rows: [] },
    ]);
    const env = {
      DB: d1Control as any,
      CONTROL_DB: d1Control as any,
      SESSION_KV: createMockKv() as any,
    } as unknown as CloudflareEnv;

    await expect(
      resolveTenantDb(env, "user-1", "org-not-a-member"),
    ).rejects.toSatisfy((err: unknown) => err instanceof Response && err.status === 403);
  });

  it("rejects ambiguous multi-org requests when requireExplicitOrg is true", async () => {
    const d1Control = createMockD1([
      { match: "organization_members", rows: [{ orgId: "org-1" }, { orgId: "org-2" }] },
    ]);
    const env = {
      DB: d1Control as any,
      CONTROL_DB: d1Control as any,
      SESSION_KV: createMockKv() as any,
    } as unknown as CloudflareEnv;

    await expect(
      resolveTenantDb(env, "user-1", undefined, { requireExplicitOrg: true }),
    ).rejects.toSatisfy((err: unknown) => err instanceof Response && err.status === 403);
  });

  it("enforces Vectorize namespace and <= 64-byte UTF-8 metadata limits", async () => {
    const ctx = { type: "org" as const, orgId: "11111111-1111-1111-1111-111111111111", userId: "u1", role: "admin" as const };
    expect(getTenantIdForContext(ctx)).toBe("org:11111111-1111-1111-1111-111111111111");
    expect(tenantVectorNamespace(ctx)).toBe("org_11111111-1111-1111-1111-111111111111");

    // Multi-byte UTF-8 truncation never splits codepoints or exceeds 64 bytes
    const longUnicode = "🚀".repeat(30); // 120 bytes
    const truncated = truncateUtf8(longUnicode, VECTORIZE_MAX_METADATA_BYTES);
    expect(new TextEncoder().encode(truncated).byteLength).toBeLessThanOrEqual(64);
    expect(truncated).not.toContain("\uFFFD");

    const meta = sanitizeVectorMetadata({
      category: "rules",
      projectKey: `org:${ctx.orgId}`,
      tags: `${"x".repeat(100)},#second`,
      isActive: true,
      entityIds: ["ent-1-" + "z".repeat(100), "ent-2"],
    });
    expect(Object.keys(meta).length).toBeLessThanOrEqual(10);
    for (const val of Object.values(meta)) {
      if (typeof val === "string") {
        expect(new TextEncoder().encode(val).byteLength).toBeLessThanOrEqual(64);
      }
    }

    const querySpy = vi.fn(async () => ({ matches: [], count: 0 }));
    const upsertSpy = vi.fn(async () => ({ count: 1, ids: ["m1"] }));
    const mockIndex = { query: querySpy, upsert: upsertSpy } as any;

    await scopedVectorQuery(mockIndex, ctx, [0.1, 0.2], { topK: 5 });
    expect(querySpy).toHaveBeenCalledWith(
      [0.1, 0.2],
      expect.objectContaining({ namespace: "org_11111111-1111-1111-1111-111111111111", topK: 5 }),
    );

    await scopedVectorUpsert(mockIndex, ctx, [{ id: "m1", values: [0.1, 0.2], metadata: meta }]);
    expect(upsertSpy).toHaveBeenCalledWith([
      expect.objectContaining({ id: "m1", namespace: "org_11111111-1111-1111-1111-111111111111" }),
    ]);
  });
});
