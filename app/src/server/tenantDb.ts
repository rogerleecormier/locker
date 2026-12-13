import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { and, eq, sql } from "drizzle-orm";
import type { D1Database } from "@cloudflare/workers-types";
import * as controlSchema from "~/db/controlSchema";
import * as tenantSchema from "~/db/tenantSchema";
import {
  d1ShardWorkers,
  d1WarmPool,
  tenantDatabases,
} from "~/db/controlSchema";
import { resolveOrgContext, type OrgContext } from "~/server/orgContext";
import { replicaRead, primaryWrite } from "~/server/d1BookmarkMiddleware";
import type { CloudflareEnv } from "~/types/cloudflare";

export type ControlDb = DrizzleD1Database<typeof controlSchema>;
export type TenantDb = DrizzleD1Database<typeof tenantSchema>;

export type TenantRouteRecord = {
  tenantId: string;
  databaseId: string;
  databaseName: string;
  shardWorkerId: string;
  serviceBinding: string;
  bindingName: string;
  schemaVersion: number;
};

export type ResolvedTenantHandle = {
  ctx: OrgContext;
  tenantId: string;
  vectorNamespace: string;
  bookmarkScopeKey: string;
  route: TenantRouteRecord | null;
  d1: D1Database;
  db: TenantDb;
  /** Execute a read-replicated query using tenant-scoped D1 session bookmarks. */
  read: <T>(query: (d1: D1Database) => Promise<T>) => Promise<T>;
  /** Execute a primary write and persist the tenant-scoped D1 session bookmark. */
  write: (writeFn: (d1: D1Database) => Promise<D1Result>) => Promise<D1Result>;
};

const ROUTE_CACHE_TTL_SECONDS = 300;

export function getControlD1(env: CloudflareEnv): D1Database {
  return env.CONTROL_DB ?? env.DB;
}

export function getControlDb(env: CloudflareEnv): ControlDb {
  return drizzle(getControlD1(env), { schema: controlSchema });
}

export function getTenantIdForContext(ctx: OrgContext): string {
  return ctx.type === "org" ? `org:${ctx.orgId}` : `usr:${ctx.userId}`;
}

export function getVectorNamespaceForTenantId(tenantId: string): string {
  // Replace ':' with '_' so namespace stays <= 40 ASCII bytes (Vectorize max 64B).
  return tenantId.replace(":", "_");
}

function routeCacheKey(tenantId: string): string {
  return `tenant_route:${tenantId}`;
}

/**
 * Look up the tenant's D1 routing record from SESSION_KV, falling back to
 * CONTROL_DB.tenant_databases. Returns null when running in legacy single-DB mode
 * or before a tenant has been provisioned into a dedicated D1.
 */
export async function lookupTenantRoute(
  env: CloudflareEnv,
  tenantId: string,
): Promise<TenantRouteRecord | null> {
  if (env.SESSION_KV) {
    try {
      const cached = await env.SESSION_KV.get<TenantRouteRecord>(routeCacheKey(tenantId), "json");
      if (cached && cached.tenantId === tenantId) {
        return cached;
      }
    } catch {
      // Cache miss or parse error — fall through to CONTROL_DB
    }
  }

  const controlDb = getControlDb(env);
  try {
    const rows = await controlDb
      .select({
        tenantId: tenantDatabases.tenantId,
        databaseId: tenantDatabases.databaseId,
        databaseName: tenantDatabases.databaseName,
        shardWorkerId: tenantDatabases.shardWorkerId,
        serviceBinding: d1ShardWorkers.serviceBinding,
        bindingName: tenantDatabases.bindingName,
        schemaVersion: tenantDatabases.schemaVersion,
        status: tenantDatabases.status,
      })
      .from(tenantDatabases)
      .innerJoin(
        d1ShardWorkers,
        eq(tenantDatabases.shardWorkerId, d1ShardWorkers.shardWorkerId),
      )
      .where(eq(tenantDatabases.tenantId, tenantId))
      .limit(1)
      .all();

    const row = rows[0];
    if (!row) return null;

    if (row.status === "suspended" || row.status === "archived") {
      throw new Response(
        JSON.stringify({ error: `Tenant vault ${tenantId} is ${row.status}` }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }

    const record: TenantRouteRecord = {
      tenantId: row.tenantId,
      databaseId: row.databaseId,
      databaseName: row.databaseName,
      shardWorkerId: row.shardWorkerId,
      serviceBinding: row.serviceBinding,
      bindingName: row.bindingName,
      schemaVersion: row.schemaVersion,
    };

    if (env.SESSION_KV) {
      await env.SESSION_KV.put(routeCacheKey(tenantId), JSON.stringify(record), {
        expirationTtl: ROUTE_CACHE_TTL_SECONDS,
      });
    }

    return record;
  } catch (err) {
    if (err instanceof Response) throw err;
    // If tenant_databases table hasn't been migrated yet, allow fallback to env.DB
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("no such table")) {
      return null;
    }
    throw err;
  }
}

/**
 * Resolve the active D1Database handle for a tenant route.
 * In sharded production, if the binding is directly attached on env (e.g. local/single-shard),
 * use it; otherwise if a Shard Worker Service Binding is present, wrap RPC/HTTP dispatch;
 * otherwise fall back to env.DB for single-DB backwards compatibility.
 */
function resolveD1Handle(env: CloudflareEnv, route: TenantRouteRecord | null): D1Database {
  if (!route) return env.DB;

  const envRecord = env as unknown as Record<string, unknown>;
  const directBinding = envRecord[route.bindingName];
  if (directBinding && typeof (directBinding as D1Database).prepare === "function") {
    return directBinding as D1Database;
  }

  return env.DB;
}

/**
 * Primary Tenant DB Resolver Middleware.
 *
 * 1. Resolves OrgContext via `resolveOrgContext()` (enforces org membership;
 *    when `requireExplicitOrg` is true, rejects ambiguous multi-org users).
 * 2. Maps context to `tenantId` (`org:<uuid>` or `usr:<uuid>`).
 * 3. Resolves the tenant's dedicated D1 handle & Vectorize namespace.
 * 4. Wraps read/write helpers with tenant-scoped D1 replication bookmarks.
 */
export async function resolveTenantDb(
  env: CloudflareEnv,
  userId: string,
  explicitOrgId?: string,
  options?: { requireExplicitOrg?: boolean },
): Promise<ResolvedTenantHandle> {
  if (options?.requireExplicitOrg && !explicitOrgId) {
    const controlDb = getControlDb(env);
    const memberships = await controlDb
      .select({ orgId: controlSchema.organizationMembers.orgId })
      .from(controlSchema.organizationMembers)
      .where(eq(controlSchema.organizationMembers.userId, userId))
      .all();

    if (memberships.length > 1) {
      throw new Response(
        JSON.stringify({
          error: "Ambiguous workspace context — pass explicitOrgId or projectKey",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }
  }

  const ctx = await resolveOrgContext(env, userId, explicitOrgId);
  const tenantId = getTenantIdForContext(ctx);
  const vectorNamespace = getVectorNamespaceForTenantId(tenantId);
  const bookmarkScopeKey = `${tenantId}:${userId}`;
  const route = await lookupTenantRoute(env, tenantId);
  const d1 = resolveD1Handle(env, route);
  const db = drizzle(d1, { schema: tenantSchema });

  const bookmarkEnv = {
    DB: d1,
    DB_REPLICA: route ? d1 : env.DB_REPLICA,
    SESSION_KV: env.SESSION_KV,
  } as unknown as Parameters<typeof replicaRead>[0];

  return {
    ctx,
    tenantId,
    vectorNamespace,
    bookmarkScopeKey,
    route,
    d1,
    db,
    read: <T>(query: (target: D1Database) => Promise<T>) =>
      replicaRead(bookmarkEnv, bookmarkScopeKey, query),
    write: (writeFn: (target: D1Database) => Promise<D1Result>) =>
      primaryWrite(bookmarkEnv, bookmarkScopeKey, writeFn),
  };
}

/**
 * Claim a pre-provisioned D1 database from `d1_warm_pool` for a new Org/Vault.
 * Returns the newly registered TenantRouteRecord, or null if the warm pool is empty.
 */
export async function claimWarmPoolDatabase(
  env: CloudflareEnv,
  tenantId: string,
): Promise<TenantRouteRecord | null> {
  const controlDb = getControlDb(env);
  const existing = await lookupTenantRoute(env, tenantId);
  if (existing) return existing;

  const candidate = await controlDb
    .select()
    .from(d1WarmPool)
    .limit(1)
    .get();

  if (!candidate) return null;

  const now = Date.now();
  // Atomically delete from warm pool first; if another request claimed it, bail out.
  const deleted = await controlDb
    .delete(d1WarmPool)
    .where(eq(d1WarmPool.databaseId, candidate.databaseId))
    .returning({ databaseId: d1WarmPool.databaseId })
    .all();

  if (deleted.length === 0) return null;

  await controlDb.insert(tenantDatabases).values({
    tenantId,
    databaseId: candidate.databaseId,
    databaseName: candidate.databaseName,
    shardWorkerId: candidate.shardWorkerId,
    bindingName: candidate.bindingName,
    schemaVersion: candidate.schemaVersion,
    sizeBytes: 0,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });

  await controlDb
    .update(d1ShardWorkers)
    .set({
      activeBindingsCount: sql`${d1ShardWorkers.activeBindingsCount} + 1`,
      updatedAt: now,
    })
    .where(and(eq(d1ShardWorkers.shardWorkerId, candidate.shardWorkerId)));

  if (env.SESSION_KV) {
    await env.SESSION_KV.delete(routeCacheKey(tenantId));
  }

  return lookupTenantRoute(env, tenantId);
}
