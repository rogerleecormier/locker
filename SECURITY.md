# Security Policy

Locker is built as a **Governed AI Engineering Context & Policy Control Plane** designed for multi-client agencies and SOC 2 engineering teams. This document outlines Locker's cryptographic architecture, secret quarantine controls, supported versions, and private vulnerability disclosure process.

---

## Cryptographic Architecture

### AES-256-GCM Envelope Encryption

All memory facts and stored credentials are encrypted at rest using **AES-256-GCM** via the Web Crypto API (`app/src/server/crypto.ts`):

- **Key Encryption Key (KEK):** The platform `ENCRYPTION_KEY` (or an Enterprise tenant's BYOK key via `byok_configs`) acts solely as a KEK to wrap and unwrap Data Encryption Keys (DEKs).
- **Per-Vault Data Encryption Keys (DEKs):** Each tenant vault (`userId`, `org:<uuid>`, or `team:<uuid>`) is assigned a unique, randomly generated 256-bit AES-GCM DEK (`crypto.subtle.generateKey`).
- **Wrapped Storage:** DEKs are wrapped with the KEK (`wrapDEK`) using a fresh 12-byte random IV and stored in the `vault_keys` D1 table as `iv_hex:ciphertext_hex`.
- **Separation of Compromise:** Compromising `ENCRYPTION_KEY` alone cannot decrypt data without the wrapped DEKs in D1; compromising D1 alone cannot decrypt data without the KEK.

### Ephemeral DEK & Plaintext Handling

Locker minimizes key and plaintext residency in Worker memory:

- **Non-Extractable Runtime Keys:** When a wrapped DEK is fetched from D1, `unwrapDEK()` decrypts it with the KEK, immediately imports it into Web Crypto with `extractable: false`, and zeroes out intermediate `Uint8Array` buffers (`iv.fill(0)`, `ciphertext.fill(0)`, `dekBytes.fill(0)`).
- **Ephemeral Plaintext Scopes:** `decryptEphemeral()` returns an `EphemeralPlaintext` wrapper (`app/src/server/crypto.ts`) that decodes UTF-8 plaintext only within the narrowest execution scope (such as semantic reranking or MCP response assembly) and exposes `.drop()` to explicitly zero the underlying `Uint8Array` buffer (`this.bytes.fill(0)`) once used.
- **Zero External AI Leakage:** Embeddings (`bge-m3`) and inference run on **Cloudflare Workers AI** inside the Cloudflare edge boundary—vault contents are not sent to external third-party LLM providers for indexing or reranking.

---

## DLP & Non-Destructive Secret Quarantine

Locker enforces a write-time **Data Loss Prevention (DLP)** layer (`app/src/server/dlp.ts`) to prevent accidental exposure of credentials and PII to AI agents:

- **Three-Tier Detection:**
  1. **PII Detection:** Regex matching for emails, US phone numbers, credit card numbers, and SSNs.
  2. **Structural Secret Patterns:** High-confidence regex matching for AWS access keys (`AKIA...`), Stripe keys (`sk_live_...` / `pk_live_...`), GitHub tokens (`ghp_...`, `github_pat_...`), Slack tokens (`xox...`), Google API keys (`AIza...`), database connection URIs with embedded credentials, and PEM private keys.
  3. **Entropy-Gated Key-Value Secrets:** Generic secret assignments (`api_key`, `secret`, `password`, `token`, `Bearer`, JSON secret fields) require both a pattern match and high Shannon entropy (`>= 4.05` bits/char, minimum 16 characters) to avoid false positives on readable identifiers.
- **Non-Destructive Quarantine:** When sensitive data is detected at write time, the fact is encrypted and stored with `isQuarantined = true`.
- **Fail-Safe Redaction at Read Time:** During `recall_context` and automated agent retrieval, quarantined memories return `"[REDACTED]"` to AI callers until a human operator reviews and unmasks the record in the verification dashboard.

---

## Additional Platform Controls

- **ABAC & Scoped API Tokens:** `lkr_...` tokens use an 8-character lookup prefix (`extractTokenPrefix`) with PBKDF2 verification and per-tool bitmask permissions, plus optional `org:<uuid>` / `team:<uuid>` scope pinning.
- **JIT `#confidential` Access & Approval Queues:** Elevated memories require Just-in-Time approval (`jit_access_requests`), and agent-initiated mutations route through `memory_recommendations`.
- **Cryptographic Auditability:** Immutable `audit_logs` record recall, mutation, and policy denial events, and Enterprise vaults support Merkle-tree `audit_snapshots` (`app/src/server/crypto/proofs.ts`) for point-in-time inclusion verification (`/api/verify-proof`).
- **Fail-Secure CI/CD Gatekeeper:** `/api/cicd/gatekeeper` returns HTTP `500` (`pass: false`) on vault query or model errors and never silently approves a pull request on failure.

---

## Supported Versions

| Deployment / Version | Support Status | Notes |
|---|---|---|
| **Managed Cloud SaaS** (`https://locker.rcormier.dev`) | **Supported** | Continuously patched and monitored |
| **`main` branch (FSL-1.1 / Licensed Enterprise BYOC)** | **Supported** | Security fixes land directly on `main` |
| Older commits / unpatched forks | Unsupported | Upgrade to the latest `main` release |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

If you discover a security vulnerability in Locker (including authentication bypasses, tenant isolation flaws, cryptographic weaknesses, DLP bypasses, or CI/CD gatekeeper issues), please report it privately:

1. **GitHub Private Vulnerability Reporting (Preferred):**  
   Submit a confidential advisory at [github.com/rogerleecormier/locker/security/advisories/new](https://github.com/rogerleecormier/locker/security/advisories/new).
2. **What to Include:**
   - A clear description of the vulnerability and its potential impact (e.g., cross-tenant data exposure, token validation bypass).
   - Step-by-step reproduction instructions, proof-of-concept payloads, or affected file paths/endpoints.
   - Any suggested remediation if known.
3. **Response & Disclosure Timeline:**
   - **Acknowledgment:** Within 48 hours of receipt.
   - **Triage & Assessment:** Within 5 business days with severity classification and remediation plan.
   - **Coordinated Disclosure:** We ask for a reasonable remediation window before public disclosure so Managed Cloud SaaS and licensed Enterprise BYOC customers can be patched safely.
