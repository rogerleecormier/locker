# Locker

**Governed AI Engineering Context & Policy Control Plane — Managed Cloud SaaS & FSL-1.1 BYOC.**

Locker is a centralized policy and context control plane for multi-client software agencies and SOC 2 engineering teams. It governs what AI coding assistants (Claude, Cursor, Antigravity, GitHub Copilot, Gemini, ChatGPT) can recall, what rules they must follow, and what pull requests are allowed to ship—backed by per-vault AES-256-GCM envelope encryption, DLP secret quarantine, and cryptographic auditability.

- **Managed Cloud SaaS (Default):** [https://locker.rcormier.dev](https://locker.rcormier.dev)
- **Security & Cryptography:** [SECURITY.md](SECURITY.md)
- **PR Policy Gatekeeper Template:** [templates/github/pr-policy-gatekeeper.yml](templates/github/pr-policy-gatekeeper.yml)

---

## Quickstart: Managed Cloud SaaS (`https://locker.rcormier.dev`)

Get governed AI context and CI/CD policy enforcement running in under two minutes—no Cloudflare provisioning required.

### 1. Create an Organization & Scoped API Token

1. Sign in at **[https://locker.rcormier.dev](https://locker.rcormier.dev)** and create your organization (or client workspace).
2. Navigate to **Settings → API Tokens** and generate a scoped `lkr_...` token pinned to your `org:<uuid>` or `team:<uuid>` scope.

### 2. Connect Your AI Coding Assistant (MCP)

Interactive AI clients (Claude.ai, Antigravity, remote MCP) should authenticate via **OAuth 2.1 (PKCE S256)**. For headless clients or CI/CD runners, use a scoped `lkr_...` **CI/Service Token**:

```json
{
  "mcpServers": {
    "locker": {
      "url": "https://locker.rcormier.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer lkr_your_scoped_token"
      }
    }
  }
}
```

### 3. Bootstrap & Audit Your Repo (`locker-sync`)

Bootstrap a lean (`<1 KB`) `AGENTS.md` pointer, `.mcp.json`, `.agents/mcp_config.json`, and PR Gatekeeper workflow—and audit existing rule files for token bloat, plaintext secrets, and conflicts:

```bash
npx locker-sync init --project <org-or-team-key>
npx locker-sync audit --strict
```

`locker-sync` defaults to `https://locker.rcormier.dev` (override with `LOCKER_HOST` for Enterprise BYOC). Legacy static rule export (`npx locker-sync sync --format claude|cursor`) remains supported for backward compatibility.

### 4. Enforce Rules on Pull Requests

Copy [templates/github/pr-policy-gatekeeper.yml](templates/github/pr-policy-gatekeeper.yml) into `.github/workflows/locker-gatekeeper.yml` in your repository and add two GitHub Actions secrets:

- `LOCKER_PROJECT_TOKEN`: A Recall-scoped `lkr_...` token
- `LOCKER_GATEKEEPER_URL`: `https://locker.rcormier.dev`
- `LOCKER_PROJECT_KEY` *(optional variable)*: `org:<uuid>` or `team:<uuid>`

---

## 90-Second Walkthrough: The Closed-Loop Governance Workflow

Locker closes the loop between engineering standards, AI agent memory, and CI/CD enforcement:

```
Rule Change ──▶ Cascade Quarantine ──▶ Recommendation Queue ──▶ PR Policy Gatekeeper
```

1. **Rule Change**  
   An engineering lead updates an authoritative rule in the Locker vault—for example, tagging a rule `#banned_dependencies`: *"Use `date-fns`; `moment` is banned due to bundle size and maintenance status."*
2. **Cascade Quarantine**  
   Locker traverses `memory_dependencies` (`app/src/server/memory/cascade.ts`) to automatically invalidate and quarantine downstream dependent memories that reference the superseded pattern, preventing AI agents from recalling stale guidance.
3. **Recommendation Queue**  
   When AI agents propose updates or deletions during coding sessions, changes route into the human-in-the-loop **Recommendation Queue** (`memory_recommendations`) instead of silently overwriting team policy. Sensitive `#confidential` entries also require Just-in-Time (`jit_access_requests`) approval.
4. **PR Policy Gatekeeper**  
   When a developer or agent opens a pull request modifying `package.json`, lockfiles, or `*.arch.md` docs, [templates/github/pr-policy-gatekeeper.yml](templates/github/pr-policy-gatekeeper.yml) posts the structured diff to `POST /api/cicd/gatekeeper`. Locker decrypts your `#architecture`, `#rules`, and `#banned_dependencies` rules in-worker and returns HTTP `200` (pass) or HTTP `400` with an inline PR comment explaining the violation—blocking non-compliant merges automatically.

---

## Core Capabilities

- **Zero Cross-Client Leakage:** Strict `org:<uuid>` / `team:<uuid>` tenant isolation across D1 ORM queries, per-vault DEKs, and Vectorize metadata filters.
- **AES-256-GCM Envelope Encryption:** Per-vault DEKs wrapped by a platform KEK (or Enterprise BYOK), unwrapped into non-extractable Web Crypto keys with ephemeral plaintext zeroing (`EphemeralPlaintext.drop()`).
- **Non-Destructive DLP Quarantine:** Write-time regex and Shannon entropy (`>= 4.05` bits/char) scanning flags secrets and PII as `isQuarantined = true` and redacts them to `"[REDACTED]"` for AI callers until human review.
- **ABAC & Scoped Tokens:** `lkr_...` API tokens with 8-char prefix + PBKDF2 verification and per-tool bitmask permissions.
- **GraphRAG & Semantic Recall:** Hybrid D1 blind-index pre-filtering, Cloudflare Vectorize (`bge-m3`), GraphRAG entity expansion, RRF ranking, and Workers AI Cross-Encoder reranking—all inside Cloudflare's edge boundary.
- **SOC 2 Auditability & Offboarding:** Immutable `audit_logs`, **WorkOS SAML/OIDC SSO & SCIM Directory Sync** (with instant revocation), Merkle-tree `audit_snapshots` (`/api/verify-proof`), and **Cryptographic Wipe Certificates** for verifiable client vault offboarding.

---

## Pricing & Plans

| Tier | Price | Key Limits & Capabilities |
|---|---|---|
| **Sandbox** (`sandbox`) | **$0** Forever | 1 vault, up to 2 org members, 1,000 memories, 5 API tokens, 7-day audit retention, `locker-sync` CLI, Basic DLP, conflict detection |
| **Team / Agency Core** (`team`) | **$29** / seat / month ($24 annual) | Unlimited isolated client vaults, unlimited memories/recalls/teams, 50 API tokens, 90-day audit retention, cascade invalidation, recommendation queue, webhooks, PR Policy Gatekeeper, Knowledge Graph |
| **Scale / Compliance** (`scale`) | **$59** / seat / month ($49 annual) | Everything in Team + unlimited API tokens, 365-day audit retention, Priority AI & Deep-Recall 70B, BYOK encryption, Client Vault Offboarding & Cryptographic Wipe Certificates, Merkle Audit Snapshots, Custom ABAC Policies, SIEM export, WorkOS SAML SSO & SCIM Directory Sync |
| **Enterprise BYOC** (`enterprise`) | **Custom** (Self-hosted FSL-1.1 Cloudflare) | Everything in Scale + unlimited audit retention, BYOC self-hosted deployment, dedicated support & custom SLAs |

---

## FSL-1.1 Transparency & Licensed Enterprise BYOC

Locker is published under the **Functional Source License 1.1 (FSL-1.1)** ([LICENSE](LICENSE)):

- **Cryptographic Transparency:** Customers and security teams can directly audit Locker's encryption (`app/src/server/crypto.ts`), DLP quarantine (`app/src/server/dlp.ts`), Merkle proof verification (`app/src/server/crypto/proofs.ts`), and MCP isolation boundaries.
- **Licensed Enterprise BYOC:** This repository serves as the codebase for **Enterprise Bring Your Own Cloud (BYOC)** deployments running inside a customer's dedicated Cloudflare account with custom D1, Vectorize, BYOK, and SAML/OIDC SSO.
- **Commercial Restriction & Future Open Source:** You may use, copy, and modify the software for non-competing internal use; you may not use it to operate a competing commercial AI memory or policy service. On **June 8, 2028**, this version automatically converts to **Apache 2.0**.

<details>
<summary><strong>Enterprise BYOC & Local Development Setup</strong></summary>

### Prerequisites

- [Node.js](https://nodejs.org) 20+
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) (`npm install -g wrangler`)
- A Cloudflare account with D1, Vectorize, KV, Queues, and Workers AI enabled
- A Stripe account (for commercial/SaaS billing workflows)

### 1. Clone and Install

```bash
git clone https://github.com/rogerleecormier/locker.git
cd locker
npm install
```

### 2. Provision Cloudflare Resources

```bash
npm run cf:d1:create
npm run cf:vectorize:create
```

Update `app/wrangler.json` with your D1 database ID and Vectorize index binding.

### 3. Configure Environment

Create `.env` in the repository root for Drizzle/D1 migrations:

```env
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_DATABASE_ID=
CLOUDFLARE_D1_TOKEN=
```

Create `app/.dev.vars` for local Worker secrets:

```env
ENCRYPTION_KEY=          # 64-char hex string (32-byte AES-256 KEK)
BETTER_AUTH_SECRET=      # Base64 secret for JWT signing
BETTER_AUTH_URL=http://localhost:5173
ADMIN_USER_ID=
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

### 4. Migrate & Run

```bash
npm run db:migrate:local

# Vite dev server (UI + SSR)
npm run dev

# Wrangler dev (full Cloudflare emulation: D1, Vectorize, KV, Queues)
npm run start
```

### 5. Scripts & Testing

```bash
npm run test          # Vitest (app) + CLI test suite
npm run typecheck     # TypeScript validation
npm run lint          # ESLint
npm run format:check  # Prettier check
npm run deploy        # Build + deploy to Cloudflare
```

</details>

---

## Project Structure

```
locker/
├── app/                          # TanStack Start web app + MCP server (Cloudflare Workers)
│   ├── src/
│   │   ├── db/                   # Drizzle ORM schema
│   │   ├── server/               # Crypto, DLP, GraphRAG, orgContext, auth, billing, Merkle proofs
│   │   ├── routes/               # Pages, /api/mcp, /api/cicd/gatekeeper, webhooks
│   │   └── scheduled/            # Cron handlers
│   ├── drizzle/migrations/       # D1 SQL migrations
│   └── wrangler.json
├── cli/                          # locker-sync CLI package
├── templates/github/             # CI/CD workflow templates (pr-policy-gatekeeper.yml)
├── SECURITY.md                   # Cryptographic architecture & vulnerability disclosure
└── LICENSE                       # FSL-1.1
```
