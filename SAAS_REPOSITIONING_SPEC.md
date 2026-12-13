# Locker B2B SaaS Repositioning & Technical Blueprint

**Status:** Draft Specification (Aligned via `/grill-me` Architecture Review)  
**Target Product:** Managed B2B SaaS — *Governed AI Engineering Context & Policy Control Plane*  
**Beachhead Segment:** Multi-Client Software Agencies  
**Expansion Segment:** Mid-Market SOC 2 Engineering Teams  

---

## 1. Executive Summary & Positioning Shift

Locker currently operates as a self-hosted personal AI memory vault running on a user's own Cloudflare account (`README.md`, `app/wrangler.json`). However, the codebase already contains substantial enterprise-grade primitives—envelope encryption (`vault_keys`), ABAC agent tokens (`AgentPolicy`), DLP & quarantine, Just-in-Time (`#confidential`) approval queues, Merkle audit snapshots (`audit_snapshots`), causal dependency invalidation (`memory_dependencies`), and `locker-sync` CLI config distribution.

Repositioning Locker into a **Managed B2B SaaS Control Plane** requires closing four specific architectural gaps identified during codebase inspection:
1. **D1 Bindings & Tenant Isolation:** Fixing duplicate `DB` / `DB_REPLICA` bindings in `app/wrangler.json` and wiring unused `d1BookmarkMiddleware.ts` helpers into the read/write path.
2. **Better Auth & Enterprise SSO:** Wiring existing `ssoConfigs` helpers in `app/src/server/auth.ts` to live SAML/OIDC routes and replacing personal memory seeding on signup with B2B org/policy onboarding.
3. **Billing Provider & Tier Alignment:** Resolving the Paddle-vs-Stripe split (`billing.ts` implements Paddle while `package.json`, `plans.ts`, and `README.md` reference Stripe) by migrating `billing.ts` back to Stripe and restructuring tiers around Agency and SOC 2 buyers.
4. **MCP Recall Pipeline & Multi-Client Boundaries:** Enforcing explicit org/client workspace context, blocking cross-client recall by default, and consolidating duplicated logic between `app/src/routes/-_api.mcp.ts` (4,028 lines) and `app/src/server/memory/search.ts`.

---

## 2. Current-State Codebase Audit (Verified Findings)

| Subsystem | Current Implementation | Verified Gap / Discrepancy |
|---|---|---|
| **D1 & Replication** | `app/wrangler.json` defines `DB` and `DB_REPLICA`; `app/src/server/d1BookmarkMiddleware.ts` implements `replicaRead()` and `primaryWrite()`. | Both `DB` and `DB_REPLICA` point to the identical `database_id` (`6091fbef-95a2-4235-b97e-cc1f360f73b2`). `replicaRead()` and `primaryWrite()` are never called anywhere in `app/src/`. |
| **Tenant Context** | `app/src/server/orgContext.ts` provides `resolveOrgContext()` and `tenantMemoryFilter()`. | When `explicitOrgId` is omitted, `resolveOrgContext()` silently picks the user's highest-privilege org (`owner > admin > member`), creating cross-client ambiguity for agency engineers belonging to multiple client orgs. |
| **Auth & Onboarding** | `app/src/server/auth.ts` configures `betterAuth` (`emailAndPassword`, `jwt`, `@better-auth/oauth-provider`) and defines `resolveSsoConfig()`, `upsertSsoConfig()`, `setSsoActive()`. | `ssoConfigs` helpers are not mounted to `/api/auth/sso/:orgSlug` or ACS routes. `trustedOrigins` is hardcoded to `["http://localhost:*"]`. `databaseHooks.user.create.after` runs `seedNewUserMemory()` (personal rule seed). |
| **Billing** | `app/package.json` includes `"stripe": "^22.2.0"`; `app/src/lib/plans.ts` defines `isStripeBilled()` and `$12/seat` `business` tier (which includes `byokEncryption: true`). | `app/src/server/billing.ts` and `app/src/routes/api/webhooks/-paddle.ts` actually implement **Paddle** (`PADDLE_CHECKOUT_URL`, `handlePaddleWebhook`), with compatibility aliases named `createCheckoutSession` / `createPortalSession`. |
| **MCP Recall** | `app/src/routes/-_api.mcp.ts` handles JSON-RPC `recall_context` with ABAC, blind-index pre-filtering, Vectorize, GraphRAG, in-worker decryption, FTS, RRF, Cross-Encoder rerank, and JIT `#confidential`. | `-_api.mcp.ts` duplicates search/rerank logic from `app/src/server/memory/search.ts`. `crossWorkspaceSearch` is gated to `claims.scopeType === "personal"` rather than explicit org policy. |
| **CLI (`locker-sync`)** | `cli/bin/locker.mjs` & `cli/lib/sync.mjs` sync `configs` memories to `.cursorrules`, `CLAUDE.md`, `GEMINI.md`, `AGENTS.md`, `.github/copilot-instructions.md`, `.agents/rules/rules.md`. | `DEFAULT_HOST` in `cli/bin/locker.mjs` (and `BETTER_AUTH_URL` in `app/wrangler.json`) is hardcoded to `https://locker.rcormier.dev`. |
| **Cascade Test** | `test-cascade-local.mjs` tests `memory_dependencies` recursive CTE invalidation against local Miniflare SQLite. | Targets a hardcoded local `.wrangler/state/v3/d1/...` SQLite file hash rather than a portable test fixture. |

---

## 3. Target Architecture

### 3.1 D1 Bindings, Read Replication & Multi-Tenant Isolation (Best-Practice Model)

For a multi-client agency SaaS (where one agency provisions dozens of isolated client workspaces) and mid-market SOC 2 teams, **shared D1 with strict ORM + cryptographic tenant isolation and true D1 Read Replication** is the optimal Cloudflare architecture:
- **Why not D1-per-tenant?** Provisioning separate D1 databases per client workspace introduces operational migration drift across `app/drizzle/migrations/*` (35+ migrations), complicates connection routing in Workers, and slows instant agency workspace creation.
- **Tenant Isolation Layers:**
  1. **Logical / ORM Fence (`app/src/server/orgContext.ts`):** Every `memories`, `memory_graph_nodes`, `memory_dependencies`, `credentials`, `audit_logs`, and `vaults` query MUST require a resolved `OrgContext` (`type: "org"` for B2B workspaces) and apply `tenantMemoryFilter(ctx)` + `assertMemoryTenant()`.
  2. **Cryptographic Fence (`vault_keys` + `vaults`):** Each org/client workspace has a dedicated DEK (`vaultId = "org:<uuid>"`) wrapped by either the platform KEK (`ENCRYPTION_KEY`) or the tenant's BYOK (`byok_configs`). Compromising one org's DEK cannot decrypt another org's `fact` or `credentials`.
  3. **Vectorize Metadata Fence:** Every Vectorize upsert/query for org memories MUST enforce `filter.projectKey = "org:<uuid>"` (and never fall back to `userId` when an org context is active).
- **True D1 Read Replication (`app/wrangler.json` + `app/src/server/d1BookmarkMiddleware.ts`):**
  - Enable Cloudflare D1 Read Replication on `locker-db` and configure `DB_REPLICA` to use D1's read-replication binding / `withSession()` API instead of duplicating the primary `DB` binding.
  - Wire `primaryWrite(env, bookmarkScopeKey, ...)` on all D1 mutations (`commit_memory`, `update_memory`, `delete_memory`, `crud.ts`) and `replicaRead(env, bookmarkScopeKey, ...)` on all read paths (`search.ts`, `-_api.mcp.ts`).
  - Scope bookmarks by `orgId` (or `userId:orgId`) in `SESSION_KV` so read-your-writes consistency holds across team members during GraphRAG indexing and cascade invalidation.
- **Enterprise Dedicated Option:** Reserve dedicated D1 + dedicated Vectorize index as a contractual SOC 2 Enterprise deployment option (via Wrangler environment overrides), not the default multi-tenant path.

### 3.2 Better Auth, Custom Org/SSO Wiring & Onboarding

Keep the existing custom `organizations`, `organization_members`, `teams`, `team_members`, and `sso_configs` tables in `app/src/db/schema.ts` rather than migrating to Better Auth's `organization()` plugin, preserving compatibility with `org_quotas`, `vaults`, `byok_configs`, and `jit_access_requests`:
- **Wire Enterprise SSO Routes:**
  - Mount `GET /api/auth/sso/:orgSlug` using `resolveSsoConfig(orgId, env)` from `app/src/server/auth.ts` to redirect to the configured OIDC `issuerUrl` or SAML `idpSsoUrl`.
  - Mount SAML 2.0 ACS (`POST /api/auth/sso/:orgSlug/saml/acs`) and OIDC callback (`GET /api/auth/sso/:orgSlug/oidc/callback`) routes that validate assertions/tokens against decrypted `idpCert` / `clientSecret`, map attributes via `attributeMap`, and enforce `ssoConfigs.enforced` (blocking password login when enabled).
- **Production Auth Hardening:**
  - Parameterize `trustedOrigins` in `createAuth(env)` from `env.BETTER_AUTH_URL` and configured custom SaaS domains instead of `["http://localhost:*"]`.
  - Keep `@better-auth/oauth-provider` (`allowDynamicClientRegistration: false`, `validAudiences: [env.BETTER_AUTH_URL, "${env.BETTER_AUTH_URL}/api/mcp"]`) for MCP client OAuth flows (Claude, ChatGPT, Antigravity).
- **Replace Personal Signup Seeding:**
  - Remove `seedNewUserMemory(user.id, env)` from `databaseHooks.user.create.after` in `app/src/server/auth.ts`.
  - Replace with an **Org & Policy Onboarding** flow (`app/src/routes/onboarding.tsx`) that guides new B2B users to create their Agency or Engineering Org, provision their first `vaults` row + DEK, and select starter `memory_templates` (e.g., SOC 2 security rules, stack configs).

### 3.3 Stripe Billing & B2B Tier Architecture

Standardize on **Stripe** using the already-installed `stripe` (`^22.2.0`) dependency in `app/package.json`:
- **Billing Migration (`app/src/server/billing.ts` & webhooks):**
  - Replace `createPaddleCheckout` / `handlePaddleWebhook` and `PADDLE_*` env vars in `app/src/types/cloudflare.ts` with Stripe Checkout Sessions (`stripe.checkout.sessions.create`), Stripe Customer Portal (`stripe.billingPortal.sessions.create`), and Stripe Webhook verification (`POST /api/webhooks/stripe` replacing `-paddle.ts`, using `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, keeping `billing_events` idempotency).
  - Provision org `vaults` (`org:<orgId>`) and `org_quotas` on `checkout.session.completed` / `customer.subscription.created`, and suspend on `customer.subscription.deleted`.
- **Repositioned SaaS Tier Matrix (`app/src/lib/plans.ts`):**

| Tier (`PlanId`) | Target Persona | Key Limits & Pricing Model | Gated Capabilities (`PlanFeatures`) |
|---|---|---|---|
| **Free / Sandbox** (`free`) | Solo evaluation | 1 org, 100–500 memories, 2k recalls/mo, 3 API tokens | Core vault, semantic search, `locker-sync` CLI, conflict detection |
| **Agency** (`agency` — *replaces/expands `business`*) | **Beachhead:** Multi-client software agencies | Seat-based + multi-client org/workspace pack (e.g., up to 10 client orgs/workspaces, 50k recalls/mo, 50 tokens) | Multi-client `projectAliases`, `locker-sync` across repos, ABAC agent tokens, DLP & quarantine, audit logs, usage analytics |
| **Team / Business** (`business`) | Mid-market engineering teams | Per-seat/mo, 100k+ recalls/mo, unlimited teams | Everything in Agency + GraphRAG, GitHub/Linear/Slack webhooks, CI/CD Gatekeeper (`/api/cicd/gatekeeper`), JIT `#confidential` approval queue |
| **SOC 2 Enterprise** (`enterprise`) | **Expansion:** Mid-market SOC 2 orgs | Annual contract / custom seats & quotas | Everything in Team + **BYOK** (`byok_configs`), **SAML/OIDC SSO** (`sso_configs`), immutable **Merkle `audit_snapshots`** + `/api/verify-proof`, custom retention, SLA |

> **Important Tier Correction:** Move `byokEncryption: true` out of the self-serve `business` tier in `app/src/lib/plans.ts` and gate it strictly to `enterprise` (matching `enterpriseSSO: true`).

### 3.4 MCP Recall Pipeline & Policy Control Plane

Refactor `app/src/routes/-_api.mcp.ts` so the MCP JSON-RPC endpoint is a thin protocol/auth/policy wrapper over shared domain services in `app/src/server/memory/`:
1. **Mandatory Explicit Workspace Context (Zero Cross-Client Leakage):**
   - For B2B org/agency tokens, `recall_context` MUST resolve an explicit `projectKey` (`org:<uuid>` or `team:<uuid>`) via `projectAliases` (`path`, `git_remote`, `uri`, `slug`) or the token's pinned `scopeId`.
   - If `resolveOrgContext()` would otherwise guess a default org across multiple memberships when `projectKey` is omitted, return an explicit MCP error (`-32003: Ambiguous workspace context — pass projectKey or pin token scope`) rather than silently defaulting to the highest-privilege org.
   - **Block `crossWorkspaceSearch` across different `org:<uuid>` boundaries by default** so Client A's memories can never leak into Client B's agent context.
2. **Consolidate Duplicated Pipeline (`-_api.mcp.ts` -> `search.ts` + `crud.ts`):**
   - Extract the retrieval pipeline currently duplicated in `-_api.mcp.ts` (ABAC category/tag filter -> D1 `blind_index_hash` / `keyword_blind_index` pre-filter -> Vectorize `bge-m3` -> GraphRAG `expandByEntityIds` -> `decryptEphemeral` -> FTS + RRF with `authoritative` boost -> Workers AI Cross-Encoder rerank -> DLP/quarantine/JIT `#confidential` check -> `logAudit`) into a shared `executeRecallPipeline()` in `app/src/server/memory/search.ts`.
   - Keep `jitAccessRequests` (`#confidential`) and `memoryRecommendations` (agent update/delete approval queue) as first-class policy gates inside the shared pipeline.
3. **Policy & Compliance Hooks:**
   - Ensure every `recall_context` (including ABAC denials and JIT blocks) writes an immutable `auditLogs` entry with `orgId`, `tokenId`, `agentContext`, and `memoryId`s.

### 3.5 CLI (`locker-sync`) & Agency Ergonomics

- Update `DEFAULT_HOST` in `cli/bin/locker.mjs` from `https://locker.rcormier.dev` to the managed SaaS production URL (with `LOCKER_HOST` env override for enterprise self-hosted/VPC).
- Enhance `cli/lib/sync.mjs` to auto-detect `git remote get-url origin` and CWD slug when `--project` is omitted, resolving the target `org:<uuid>` via `project_aliases` so agency developers switching between client repos automatically pull the right client's `CLAUDE.md` / `.cursorrules`.

---

## 4. Phased Implementation Roadmap

### Phase 0: Foundation & Cleanup (P0)
- [ ] Fix `app/wrangler.json`: configure true D1 Read Replication for `DB_REPLICA` and parameterize `BETTER_AUTH_URL`.
- [ ] Wire `primaryWrite()` and `replicaRead()` from `app/src/server/d1BookmarkMiddleware.ts` into `app/src/server/memory/crud.ts`, `search.ts`, and `-_api.mcp.ts`.
- [ ] Harden `app/src/server/orgContext.ts` to reject ambiguous multi-org requests when `explicitOrgId` / `projectKey` is missing.
- [ ] Update `test-cascade-local.mjs` to use a configurable or ephemeral SQLite path rather than a hardcoded Miniflare hash.

### Phase 1: Agency Beachhead (P1)
- [ ] Migrate `app/src/server/billing.ts` and `app/src/routes/api/webhooks/` from Paddle to Stripe (`stripe` `^22.2.0`), updating `CloudflareEnv` in `app/src/types/cloudflare.ts`.
- [ ] Restructure `app/src/lib/plans.ts` (`free`, `agency`, `business`, `enterprise`; move `byokEncryption` to `enterprise`).
- [ ] Refactor `app/src/routes/-_api.mcp.ts` to delegate `recall_context` to shared `app/src/server/memory/search.ts` with strict single-org boundary enforcement.
- [ ] Replace `seedNewUserMemory()` in `app/src/server/auth.ts` with B2B org/policy onboarding in `app/src/routes/onboarding.tsx`.
- [ ] Update `cli/bin/locker.mjs` & `cli/lib/sync.mjs` with managed SaaS host and git-remote `projectAliases` auto-resolution.

### Phase 2: SOC 2 Mid-Market Expansion (P2)
- [ ] Wire `/api/auth/sso/:orgSlug` and SAML/OIDC ACS callback routes to `resolveSsoConfig()` in `app/src/server/auth.ts`, and parameterize `trustedOrigins`.
- [ ] Expose SOC 2 compliance exports: scheduled/on-demand `audit_snapshots` Merkle proofs (`/api/verify-proof`), `audit_logs` SIEM webhook/export, and enforced SSO + BYOK onboarding UI.

---

## 5. Verification Plan

- **Unit & Integration Tests:** Run `npm run test` (Vitest in `app/` and Node test runner in `cli/tests/run-tests.mjs`) after each phase; add tests for multi-org isolation (`orgContext.test.ts`), Stripe webhook idempotency (`billing.ts`), and `recall_context` cross-client boundary rejection.
- **Typecheck & Lint:** Run `npm run typecheck` and `npm run lint` across `app/`.
- **Local Wrangler Emulation:** Verify `d1BookmarkMiddleware` + Vectorize + Queues end-to-end via `npm run start` (`wrangler dev`).
