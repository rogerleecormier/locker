# Locker 🔒

**Locker** is a **Governed AI Engineering Context & Policy Control Plane** and Model Context Protocol (MCP) server for multi-client software agencies and SOC 2 engineering teams. It provides isolated, AES-256-GCM encrypted Organization, Team, and Client Vaults exposed to AI coding assistants (Claude, Cursor, Antigravity, GitHub Copilot, Gemini, ChatGPT) via OAuth 2.1 and scoped CI/Service tokens.

With Locker, teams manage authoritative rules, policies, and project context via the web control plane, bootstrap lean `AGENTS.md` pointers with `npx locker-sync init`, and enforce rules on pull requests via the CI/CD PR Policy Gatekeeper.

---

## 🚀 Tech Stack

Locker is built using a modern, high-performance Cloudflare-native stack:

*   **Framework**: [TanStack Start](https://tanstack.com/router/latest/docs/start/overview) (utilizing Vite and SSR on Cloudflare Pages)
*   **Routing & State**: [TanStack Router](https://tanstack.com/router) & [TanStack Query (React Query)](https://tanstack.com/query)
*   **Frontend**: React 19 with Vanilla CSS for customized, premium styling
*   **Database**: Cloudflare D1 (Serverless SQLite Database)
*   **ORM**: [Drizzle ORM](https://orm.drizzle.team/)
*   **Vector Database**: Cloudflare Vectorize (for high-speed semantic search)
*   **AI Integration**: Cloudflare Workers AI
    *   `@cf/baai/bge-m3` — Text embedding generation
    *   `@cf/meta/llama-3.3-70b-instruct-fp8-fast` — Memory extraction & categorization
*   **Protocol Integration**: Model Context Protocol (MCP) server endpoints

---

## ✨ Key Features

1.  **Isolated Client Vaults & Envelope Encryption**:
    *   Per-vault AES-256-GCM DEKs wrapped by a platform KEK (or tenant BYOK on Scale / Enterprise), strict D1 & Vectorize tenant fencing, and non-destructive DLP secret quarantine (`>= 4.05` bits/char entropy threshold).
2.  **Anti-Bloat CLI & PR Policy Gatekeeper**:
    *   Bootstrap lean `<1 KB` `AGENTS.md` pointers and MCP configs with `npx locker-sync init`, audit repos for bloat/secrets with `npx locker-sync audit`, and enforce rules on pull requests via `POST /api/cicd/gatekeeper`.
3.  **Enterprise Identity & Verifiable Offboarding**:
    *   WorkOS SAML/OIDC SSO and SCIM Directory Sync with instant revocation, Merkle-tree `audit_snapshots` (`/api/verify-proof`), and signed **Cryptographic Wipe Certificates** for client offboarding.
4.  **Model Context Protocol (MCP) Server**:
    *   Exposes a native JSON-RPC MCP endpoint at `/api/mcp` with OAuth 2.1 (PKCE S256) for interactive clients and scoped `lkr_...` CI/Service tokens for headless automation.
    *   Core tools include `recall_context` (hybrid GraphRAG + `bge-m3` + blind-index recall) and `commit_memory` (DLP-scanned encrypted persistence).
5.  **Optional Bulk Import**:
    *   Ingest legacy plain text, structured JSON, or exported conversations with Workers AI categorization, deduplication, and DLP quarantine checks before commit.

---

## 🛠️ Getting Started

### Prerequisites

*   Node.js (v18+)
*   npm or pnpm
*   Cloudflare Wrangler CLI (installed automatically as dev dependency)

### Installation

1.  Clone the repository and navigate to the project folder:
    ```bash
    git clone https://github.com/rogerleecormier/locker.git
    cd locker/locker
    ```
2.  Install dependencies:
    ```bash
    npm install
    ```

### Local Development

1.  Initialize the local D1 SQLite database and apply migrations:
    ```bash
    npm run db:migrate:local
    ```
2.  Start the local dev server:
    ```bash
    npm run dev
    ```
    This launches the local Vite dev server. Open the displayed local address (typically `http://localhost:3000`) in your browser.

3.  Alternatively, run the app using wrangler dev:
    ```bash
    npm run start
    ```

---

## 📜 Available Scripts

Below is a reference of the npm scripts defined in `package.json`:

*   `npm run dev` — Start the Vite dev server for local UI development.
*   `npm run build` — Build the application for production.
*   `npm run start` — Run a local worker environment using Wrangler.
*   `npm run deploy` — Build the application and deploy it live to Cloudflare Pages.
*   `npm run db:generate` — Generate Drizzle migrations after schema changes.
*   `npm run db:migrate:local` — Apply migrations to your local D1 database.
*   `npm run db:migrate:remote` — Apply migrations to your production Cloudflare D1 database.
*   `npm run db:studio` — Open Drizzle Studio to inspect and edit your local database.
*   `npm run typecheck` — Perform typescript compilation checks across all files.

---

## 🔒 Security & Privacy

See the repository root [SECURITY.md](../SECURITY.md) for full details on AES-256-GCM envelope encryption, DLP secret quarantine, Cryptographic Wipe Certificates, and private vulnerability disclosure.
