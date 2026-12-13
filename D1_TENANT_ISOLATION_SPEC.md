# Locker D1 Database-per-Tenant Isolation Specification

**Status:** Approved Architecture (Aligned via `/grill-me` Review)  
**Supersedes:** Section 3.1 ("shared D1") of [SAAS_REPOSITIONING_SPEC.md](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/SAAS_REPOSITIONING_SPEC.md)  
**Target:** Control-Plane + Tenant-D1 Architecture (1 isolated D1 database per Organization / Client Vault or Personal Vault)

---

## 1. Executive Summary & Cloudflare Limit Envelope

To eliminate single-threaded SQLite write contention across tenants and deliver physical data isolation for multi-client software agencies and SOC 2 teams, Locker evolves from a single shared `locker-db` ([app/wrangler.json](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/wrangler.json)) to a **Control-Plane + Tenant-D1** architecture.

This design is explicitly engineered around Cloudflare's platform limits:

| Cloudflare Resource | Platform Limit | Locker Architecture Constraint |
|---|---|---|
| **D1 Databases per Account** | 100,000 included (Paid) | 1 D1 per Org / Client Vault (+ 1 `CONTROL_DB`) |
| **D1 Max Database Size** | 10 GB per D1 database | Telemetry + quota alerts at 80% (8 GB) / 95% (9.5 GB) |
| **D1 Max Query Result Size** | 50 MB per query | Keyset pagination (`LIMIT <= 500`) + chunked R2/streaming exports |
| **Static Bindings per Worker** | ~5,000 bindings per Worker | **Sharded Dispatch Workers** (max 4,000 D1 bindings per shard) |
| **Vectorize Metadata Indexes** | 10 indexes per Vectorize index | Isolate tenants via Vectorize `namespace` (not metadata filter) |
| **Vectorize Metadata String** | 64-byte UTF-8 max per indexed value | Truncate/hash `tags` and `entityIds` to `<= 64` UTF-8 bytes |

---

## 2. Control-Plane vs. Tenant D1 Schema Split

All 43 tables in [app/src/db/schema.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/db/schema.ts) are partitioned into two Drizzle schemas: `controlSchema.ts` (global `CONTROL_DB`) and `tenantSchema.ts` (per-tenant `TENANT_DB`).

### 2.1 Strict Schema Partitioning

#### A. Control-Plane DB (`CONTROL_DB`) — Global Identity, Auth, Billing, Routing
Holds cross-tenant identity, authentication, billing, org membership, and D1 shard routing:

- **Auth & Identity (Better Auth):** `user`, `session`, `account`, `verification`, `totp_secrets`
- **OAuth 2.1 / MCP Provider:** `jwks`, `oauthClient`, `oauthAccessTokenV2`, `oauthRefreshToken`, `oauthConsentV2`, `api_tokens`
- **Org Topology & SSO:** `organizations`, `organization_members`, `teams`, `team_members`, `invitations`, `sso_configs`, `project_aliases`
- **Billing, Quotas & Platform:** `user_plans`, `plan_events`, `billing_events`, `org_quotas`, `feature_overrides`, `waitlist`, `rate_limit_counters`, `system_settings`, `memory_templates`, `webhook_events`, `token_usages`
- **New Tenant D1 Routing & Pool Tables:**
  - `tenant_databases`: `tenantId` (PK, `org:<uuid>` or `usr:<uuid>`), `databaseId` (Cloudflare D1 UUID), `databaseName`, `shardWorkerId`, `bindingName` (e.g., `T_0042`), `schemaVersion` (integer), `sizeBytes`, `status` (`active` | `provisioning` | `suspended` | `archived`), `createdAt`, `updatedAt`
  - `d1_shard_workers`: `shardWorkerId` (PK, e.g., `d1-shard-01`), `serviceBinding` (e.g., `D1_SHARD_01`), `activeBindingsCount` (max `4000`), `status` (`active` | `draining` | `full`)
  - `d1_warm_pool`: `databaseId` (PK), `databaseName`, `shardWorkerId`, `bindingName`, `schemaVersion`, `createdAt` (pre-created, migrated, and bound D1s ready for instant `<50ms` assignment)

#### B. Tenant Vault D1 (`TENANT_DB`) — Isolated Per-Org / Client Vault
Every Organization (or Personal Vault) receives its own physical D1 database containing only its own sensitive data and compliance records:

- **Vaults & Encryption Keys:** `vaults`, `vault_keys`, `byok_configs`
- **Memories & Versioning:** `memories`, `memory_versions`, `memory_chunks`
- **GraphRAG & Integrity:** `memory_graph_nodes`, `memory_graph_edges`, `memory_dependencies`, `memory_conflicts`, `memory_recommendations`
- **Secrets & JIT Access:** `credentials`, `jit_access_requests`
- **Compliance & Notifications:** `audit_logs`, `audit_snapshots`, `notifications`

> **Why `audit_logs`, `audit_snapshots`, and `jit_access_requests` live in `TENANT_DB`:**  
> Putting audit logs and Merkle snapshots inside the tenant's physical D1 eliminates cross-tenant write contention on high-volume MCP `recall_context` logging, keeps compliance exports/deletions physically isolated per client, and ensures `audit_snapshots` Merkle roots cover only that tenant's vault. Cross-tenant platform telemetry (e.g., aggregate billing usage) stays in `token_usages` on `CONTROL_DB`.

### 2.2 Drizzle Schema & Migration Strategy

1. **Split Schema Files:**
   - `app/src/db/controlSchema.ts` + `app/drizzle/migrations/control/`
   - `app/src/db/tenantSchema.ts` + `app/drizzle/migrations/tenant/`
2. **Versioned Tenant Migrations:**
   - Track `schemaVersion` in `CONTROL_DB.tenant_databases` and a local `_schema_meta` row in each `TENANT_DB`.
   - Deployments run a queue-backed **Tenant Migration Fan-Out** (`TENANT_MIGRATION_QUEUE`) that applies pending `tenant/` SQL migrations in batches to all `active` tenant DBs and `d1_warm_pool` DBs.
   - On-demand lazy check: if a request hits a `TENANT_DB` whose `schemaVersion < CURRENT_TENANT_SCHEMA_VERSION`, the Shard Worker runs the idempotent migration before serving or returns `503 Retry-After` during lock.

---

## 3. Dynamic D1 Provisioning & Sharded Worker Dispatch

Because Cloudflare Workers enforce a **~5,000 static bindings per Worker** limit, a single Worker cannot bind to 10,000–100,000 tenant D1 databases directly. Locker solves this with **Sharded Dispatch Workers** + a **Warm Pre-Provisioned Pool**.

### 3.1 Topology

```text
Client / MCP / CLI
       │
       ▼
┌──────────────────────────────────────────────┐
│  Router Worker (`locker` in wrangler.json)   │
│  - Holds: CONTROL_DB, SESSION_KV, AI,        │
│    VECTOR_INDEX, Service Bindings:           │
│    D1_SHARD_01 .. D1_SHARD_N                 │
└──────┬──────────────────────────┬────────────┘
       │ 1. Resolve tenantId      │ 2. Dispatch query / tx
       ▼                          ▼
┌──────────────┐       ┌───────────────────────────────────┐
│  CONTROL_DB  │       │  Shard Worker (`locker-d1-shard-N`)│
│  (Routing +  │       │  - Holds up to 4,000 D1 bindings  │
│   Auth +     │       │    (`T_0001` .. `T_4000`)         │
│   Billing)   │       │  - Executes Drizzle + D1 Sessions │
└──────────────┘       └───────────────────────────────────┘
```

### 3.2 Warm Pool & Dynamic Provisioning Flow

1. **Instant Org / Client Vault Creation (`< 50ms`):**
   - When an agency creates a new Client Org, the Router Worker atomically claims one row from `CONTROL_DB.d1_warm_pool`, inserts it into `tenant_databases` (`tenantId = "org:<uuid>"`), seeds `vaults` + `vault_keys` in that `TENANT_DB`, and caches the route in `SESSION_KV` (`tenant_route:org:<uuid>`).
2. **Asynchronous Pool Replenishment:**
   - A Cron / Queue worker monitors `d1_warm_pool` depth (target: 50–200 warm DBs).
   - When low, it calls the **Cloudflare D1 REST API** (`POST /accounts/{account_id}/d1/database`) to create new D1 databases, runs `tenant/` migrations via D1 REST `/query` or shard bootstrap, and triggers a CI/CD or Cloudflare Workers API binding update on the active Shard Worker (`activeBindingsCount < 4000`).
   - When a Shard Worker reaches `4,000` bindings, `d1_shard_workers.status` flips to `full` and a new shard (`d1-shard-(N+1)`) is provisioned.

### 3.3 Drizzle Connection Factory & Read Replication

Replace direct `drizzle(env.DB)` calls (currently scattered across `app/src/server/`, `app/src/routes/`, and `app/src/ssr.tsx`) with two explicit factories:

- `getControlDb(env)`: returns `drizzle(env.CONTROL_DB)` for auth, org membership, billing, and routing.
- `getTenantDb(env, tenantCtx)`:
  1. Resolves `OrgContext` via hardened `resolveOrgContext()` in [app/src/server/orgContext.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/server/orgContext.ts) (rejecting ambiguous multi-org requests with `403` / MCP `-32003`).
  2. Looks up `(shardWorkerId, bindingName)` in `SESSION_KV` -> `CONTROL_DB.tenant_databases`.
  3. Returns a typed Drizzle-compatible proxy / RPC client targeting `env[shardWorkerId]` with `bindingName` and tenant-scoped D1 read-replication bookmark (`d1_bookmark:${tenantId}:${userId}`) via [app/src/server/d1BookmarkMiddleware.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/server/d1BookmarkMiddleware.ts).

### 3.4 10 GB Per-DB Cap Enforcement

- Periodic telemetry job records `meta.size_after` from D1 query responses into `CONTROL_DB.tenant_databases.sizeBytes`.
- At **80% (8 GB)**: emit warning notification + `org_quotas` alert.
- At **95% (9.5 GB)**: block non-essential writes (versions/snapshots) and prompt archive/pruning or dedicated shard split.

---

## 4. Vectorize Namespace & Metadata Filtering Strategy

Cloudflare Vectorize (`VECTOR_INDEX`: `locker-memories-v2` in [app/wrangler.json](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/wrangler.json)) enforces two hard limits:
- **Maximum 10 metadata indexes** per Vectorize index.
- **Maximum 64-byte UTF-8** string length per indexed metadata value (longer strings are truncated at indexing time, causing silent filter misses).

### 4.1 Tenant Isolation via Vectorize `namespace`

Instead of consuming a metadata index slot for `orgId` or `userId`, **every Vectorize operation (`upsert`, `query`, `deleteByIds`) MUST specify `namespace`**:

- **Org / Client Vault:** `namespace = "org_" + orgId` (40 bytes, well under 64-byte namespace limit).
- **Personal Vault:** `namespace = "usr_" + userId` (40 bytes).

This guarantees physical/engine-level isolation at Vectorize query time and prevents cross-tenant leakage even if a metadata filter is omitted.

### 4.2 Metadata Index Budget (<= 10 Indexes) & 64-Byte UTF-8 Enforcement

Currently, `import.ts`, `crud.ts`, `recommendations.ts`, and `-_api.mcp.ts` pass `{ userId, category, tags, projectKey, entityIds }`, where `entityIds: entityIds.join(" ")` can easily exceed 64 UTF-8 bytes.

Target metadata index allocation (5 of 10 slots used, 5 reserved):

| Slot | Field | Type | 64-Byte UTF-8 Rule |
|---|---|---|---|
| 1 | `category` | `string` | Validated enum (`rules`, `configs`, `projects`, `references`, `preferences`, `architecture`, etc., <= 32B) |
| 2 | `projectKey` | `string` | `org:<uuid>` (40B), `team:<uuid>` (41B), or `""` |
| 3 | `primaryTag` | `string` | First normalized tag, truncated to `<= 64` UTF-8 bytes via `truncateUtf8(tag, 64)` |
| 4 | `isActive` | `boolean` | `"true"` / `"false"` (or boolean index) |
| 5 | `entityHash` | `string` | 16-char hex FNV-1a/SHA-256 prefix of primary entity ID (16B) |

> **Note on `entityIds`:** Multi-entity GraphRAG expansion continues to run in `TENANT_DB` (`memory_graph_nodes` + `memory_graph_edges`) rather than relying on space-joined `entityIds` string matching in Vectorize.

---

## 5. Keyset Pagination & 50 MB D1 Result Cap

### 5.1 Audited Offenders in Current Codebase

Inspection of `app/src/` identified the following `.offset()` and unbounded `.all()` queries that risk `O(N)` scan degradation or exceeding D1's **50 MB query result cap**:

1. [app/src/routes/admin.tsx](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/routes/admin.tsx#L1156) (`getAdminAuditLogs`): `.orderBy(desc(auditLogs.timestamp)).limit(limit).offset(offset)`
2. [app/src/server/memory/search.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/server/memory/search.ts#L558) (`getOrgAuditLogs`, `getSiteAuditLogs`, `exportAuditLogsCsv`, `exportSiteAuditLogsCsv`): `.offset(offset)` and `.limit(5000).all()`
3. [app/src/server/memory/crud.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/server/memory/crud.ts#L703) (`getArchivedMemories`): `.offset(data.offset)`
4. [app/src/ssr.tsx](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/ssr.tsx#L585-L627) (ZIP Export): unbounded `.select().from(memories).all()` and `.select().from(auditLogs).all()`

### 5.2 Composite `(timestamp, id)` Keyset Cursor Standard

All audit log and list endpoints MUST replace `offset` with an opaque Base64url-encoded composite cursor `{ ts: number, id: string }`:

- **Required Composite Indexes (in `tenantSchema.ts`):**
  - `CREATE INDEX idx_audit_logs_ts_id ON audit_logs(timestamp DESC, id DESC);`
  - `CREATE INDEX idx_memories_active_ts_id ON memories(is_active, timestamp DESC, id DESC);`
- **Query Pattern (`limit` capped at `<= 500`):**
  ```sql
  SELECT * FROM audit_logs
  WHERE (timestamp < :cursorTs OR (timestamp = :cursorTs AND id < :cursorId))
  ORDER BY timestamp DESC, id DESC
  LIMIT :limit + 1;
  ```
- **Response Shape:** `{ items, nextCursor: string | null, hasMore: boolean }` (dropping `SELECT count(*)` on large audit tables in favor of `limit + 1` lookahead).

### 5.3 Chunked Streaming Export (Staying Under 50 MB D1 Cap)

Replace the unbounded `.all()` export in [app/src/ssr.tsx](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/ssr.tsx#L585-L627) and `.limit(5000)` CSV export in [app/src/server/memory/search.ts](file:///c:/Users/roger/OneDrive/Documents/Archives/dev/locker/app/src/server/memory/search.ts#L916) with a **keyset-batched streaming pipeline**:

1. Query `memories` and `audit_logs` from `TENANT_DB` in keyset batches of **`BATCH_SIZE = 500`** rows (keeping each D1 response `< 2 MB`, well below the 50 MB cap).
2. Decrypt each batch in-worker using the tenant's `vault_keys` DEK (clearing `ephemerals` after each batch to bound Worker memory).
3. Stream batches as **NDJSON** (`application/x-ndjson`) or stage into **Cloudflare R2** multipart upload (`EXPORTS_BUCKET`) for async ZIP generation with incremental HMAC-SHA256 signing (`EXPORT_SIGNING_KEY`), returning a signed short-lived download URL when complete.

---

## 6. Phased Rollout & Verification Plan

| Phase | Deliverable | Verification |
|---|---|---|
| **P0: Schema & Keyset** | Split `controlSchema.ts` / `tenantSchema.ts`; replace `.offset()` in `admin.tsx`, `search.ts`, `crud.ts` with `(timestamp, id)` keyset cursors; chunked export in `ssr.tsx`. | Vitest unit tests for cursor tie-breaking (identical `timestamp`, distinct `id`) + 50 MB guardrails. |
| **P1: Vectorize Namespace** | Update `search.ts`, `crud.ts`, `import.ts`, `recommendations.ts`, `versions.ts`, and `-_api.mcp.ts` to pass `namespace: org_<id> \| usr_<id>` and `truncateUtf8(..., 64)`. | Integration test asserting cross-namespace isolation and `<= 64B` metadata values. |
| **P2: Shard Worker & Warm Pool** | Implement `locker-d1-shard` Worker, `tenant_databases` + `d1_warm_pool` tables, `getTenantDb(env, ctx)`, and `TENANT_MIGRATION_QUEUE`. | Local Miniflare multi-DB test + `wrangler dev` Service Binding dispatch test. |
| **P3: Tenant Cutover** | Dual-write / backfill existing orgs from `locker-db` into per-org D1s, verify Merkle `audit_snapshots` parity, flip `tenant_databases.status = 'active'`. | `npm run typecheck`, `npm run lint`, `npm run test`, and end-to-end `recall_context` + export verification. |
