import { createFileRoute, Link } from "@tanstack/react-router";
import { LockerPadlock } from "~/components/LockerLogo";
import { FadeIn } from "~/components/landing/LandingAnimations";
import { Section, SectionLabel, Step } from "~/components/landing/LandingPrimitives";
import { HeroStackCreatorMockup, MemoryTemplatesMockup, ReviewQueueMockup, McpCallMockup, TokenMockup, EncryptionMockup } from "~/components/landing/LandingMockups";
import { PlatformScroller } from "~/components/landing/PlatformScroller";
import { PlaygroundCard } from "~/components/landing/PlaygroundCard";
import { FeatureFilter } from "~/components/landing/FeatureFilter";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Locker — Governed AI Context & Client Isolation for Engineering Teams" },
      {
        name: "description",
        content:
          "Managed B2B SaaS control plane for governed AI engineering context: isolated Client Vaults, Cascade Rule Quarantine, Recommendation Queue, PR Policy Gatekeeper, and Merkle Audit Snapshots.",
      },
      {
        property: "og:title",
        content: "Locker — Governed AI Context & Client Isolation for Engineering Teams",
      },
      {
        property: "og:description",
        content:
          "Enforce architectural standards across AI coding agents with 256-bit AES-GCM envelope encryption, 5 governed MCP tools, and Edge-Native Cloudflare Workers.",
      },
    ],
  }),
  component: LandingPage,
});

// ── Shared SVG icons ──────────────────────────────────────────────────────────
function IconCode() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>;
}
function IconDevOps() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h3m3 0h-3m0 0v-3m0 3v3"/></svg>;
}
function IconCompliance() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>;
}
function IconCalendar() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>;
}

function CheckItem({ children }: { children: React.ReactNode }) {
  return (
    <li style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, color: "var(--text-muted)", textAlign: "left" }}>
      <svg style={{ flexShrink: 0, marginTop: 2 }} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
      {children}
    </li>
  );
}

// ── Main landing page ─────────────────────────────────────────────────────────
function LandingPage() {
  return (
    <div style={{ overflowX: "hidden" }}>
      <style>{`
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
        @keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-8px)} }
        @keyframes shimmer { 0%{background-position:-400px 0} 100%{background-position:400px 0} }
        @keyframes spin-slow { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
      `}</style>

      {/* ── HERO ── */}
      <div className="relative text-center overflow-hidden px-6 pt-12 pb-16 md:pt-[100px] md:pb-20">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-[60%] w-[320px] h-[320px] md:w-[700px] md:h-[700px] rounded-full pointer-events-none" style={{ background: "radial-gradient(circle, rgba(168,85,247,0.12) 0%, transparent 70%)" }} />

        <div style={{ position: "relative", maxWidth: 780, margin: "0 auto" }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: 24 }}>
            <div style={{ width: 64, height: 64, borderRadius: 18, background: "var(--accent-dim)", border: "1px solid rgba(168,85,247,0.35)", display: "flex", alignItems: "center", justifyContent: "center", animation: "float 4s ease-in-out infinite" }}>
              <LockerPadlock size={28} />
            </div>
          </div>

          <div>
            <div style={{ display: "inline-block", fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)", background: "var(--accent-dim)", border: "1px solid rgba(168,85,247,0.3)", borderRadius: 999, padding: "4px 12px", marginBottom: 18 }}>
              B2B AI Governance &amp; Client Isolation Control Plane
            </div>
            <h1 style={{ fontSize: "clamp(34px, 5.5vw, 58px)", fontWeight: 800, letterSpacing: "-0.04em", color: "var(--text)", lineHeight: 1.1, marginBottom: 20 }}>
              Governed AI Context &amp; Client Isolation for{" "}
              <span style={{ color: "var(--accent)" }}>Engineering Teams</span>
            </h1>
            <p style={{ fontSize: 17, color: "var(--text-muted)", lineHeight: 1.7, maxWidth: 680, margin: "0 auto 36px", fontWeight: 400 }}>
              Enforce architectural standards across multi-client repositories with isolated{" "}
              <strong style={{ color: "var(--text)" }}>Client Vaults</strong>,{" "}
              <strong style={{ color: "var(--text)" }}>Cascade Rule Quarantine</strong>, a mandatory{" "}
              <strong style={{ color: "var(--text)" }}>Recommendation Queue</strong>,{" "}
              <strong style={{ color: "var(--text)" }}>PR Policy Gatekeeper</strong>, and{" "}
              <strong style={{ color: "var(--text)" }}>Merkle Audit Snapshots</strong>. Sync scoped rules with{" "}
              <code style={{ fontFamily: "monospace", fontSize: 15, color: "var(--accent)" }}>npx locker-sync sync</code>.
            </p>

            <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
              <Link to="/signup" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 28px", background: "var(--accent)", color: "#fff", fontWeight: 700, fontSize: 14, borderRadius: 10, textDecoration: "none", transition: "background 0.15s, transform 0.15s" }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--accent-hover)"; (e.currentTarget as HTMLElement).style.transform = "translateY(-1px)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--accent)"; (e.currentTarget as HTMLElement).style.transform = "none"; }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 21V9"/></svg>
                Start Free Sandbox
              </Link>
              <Link to="/docs" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 24px", background: "transparent", color: "var(--text-muted)", fontWeight: 600, fontSize: 14, borderRadius: 10, border: "1px solid var(--border)", textDecoration: "none", transition: "border-color 0.15s, color 0.15s" }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--accent)"; (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLElement).style.color = "var(--text-muted)"; }}
              >
                Read the Docs →
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* ── STATS ── */}
      <div style={{ borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)", background: "var(--surface)" }}>
        <div className="grid grid-cols-2 md:grid-cols-4 mx-auto w-full px-6 py-8" style={{ maxWidth: "960px" }}>
          {[
            { value: "256-bit", label: "AES-GCM Envelope Encryption" },
            { value: "5", label: "Governed MCP Tools" },
            { value: "25+", label: "Compatible AI Clients" },
            { value: "Edge-Native", label: "Cloudflare Workers" },
          ].map(({ value, label }, i) => (
            <div
              key={label}
              className={`text-center px-4 py-4 border-[var(--border)] ${i < 3 ? "border-b-0 border-r md:border-r" : ""} ${i < 2 ? "border-b md:border-b-0" : ""}`}
            >
              <div style={{ fontSize: "clamp(24px, 3vw, 32px)", fontWeight: 800, color: "var(--accent)", letterSpacing: "-0.03em", lineHeight: 1 }}>
                {value}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>{label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── PLAYGROUND ── */}
      <div style={{ borderBottom: "1px solid var(--border)" }}>
        <PlaygroundCard />
      </div>

      {/* ── STACK WIZARD SECTION ── */}
      <Section>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
          <div className="min-w-0">
            <FadeIn>
              <SectionLabel>Stack Creator</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                Bootstrap agent behavior from your codebase stack
              </h2>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                Define your project's language, framework, database, and ORM. Locker generates optimized{" "}
                <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>.cursorrules</code>,{" "}
                <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>CLAUDE.md</code>,{" "}
                <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>AGENTS.md</code>, and four other agent config formats dynamically — preventing context drift and token overhead.
              </p>
              <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <CheckItem>Tailored coding constraints generated dynamically from 12 stack categories</CheckItem>
                <CheckItem>Outputs: Cursor, Claude Code, Copilot, Gemini CLI, Antigravity, OpenAI Codex</CheckItem>
                <CheckItem>Optimized instructions reduce context-window waste and hallucinations</CheckItem>
                <CheckItem>Sync to disk via <code style={{ fontFamily: "monospace", fontSize: 12, color: "var(--accent)" }}>npx locker-sync sync</code> or wire into your pre-commit hook</CheckItem>
                <CheckItem>Save reusable stack profiles as team templates for one-click onboarding</CheckItem>
              </ul>
            </FadeIn>
          </div>
          <div className="min-w-0 overflow-hidden">
            <FadeIn delay={150}>
              <div style={{ animation: "float 6s ease-in-out infinite" }}>
                <HeroStackCreatorMockup />
              </div>
            </FadeIn>
          </div>
        </div>
      </Section>

      {/* ── MCP ENDPOINT ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
        <Section>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
            <div className="min-w-0 overflow-hidden">
              <FadeIn delay={150}>
                <McpCallMockup />
              </FadeIn>
            </div>
            <div className="min-w-0">
              <FadeIn>
                <SectionLabel>MCP Protocol</SectionLabel>
                <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                  5 Governed MCP Tools over a single universal endpoint
                </h2>
                <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                  Connect any MCP-compatible client to your vault via one{" "}
                  <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>/api/mcp</code>{" "}
                  endpoint. JSON-RPC 2.0 streamable HTTP transport. Sign in with OAuth once, or supply a Bearer token for headless agents.
                </p>
                <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                  <CheckItem><strong style={{ color: "var(--text)" }}>recall_context</strong> — hybrid bge-m3 + FTS5 + RRF fusion, Llama-3.3-70B cross-encoder reranking, GraphRAG entity expansion</CheckItem>
                  <CheckItem><strong style={{ color: "var(--text)" }}>commit_memory / update_memory / delete_memory</strong> — agent mutations queue for human approval; destructive ops never execute silently</CheckItem>
                  <CheckItem><strong style={{ color: "var(--text)" }}>store_credential / retrieve_credential</strong> — encrypted secret vault, returned as <code style={{ fontFamily: "monospace", fontSize: 12, color: "var(--accent)" }}>[REDACTED]</code> unless explicitly authorized</CheckItem>
                  <CheckItem><strong style={{ color: "var(--text)" }}>sync_agent_configs</strong> — compile and write all agent config formats to disk in one call</CheckItem>
                  <CheckItem><strong style={{ color: "var(--text)" }}>list_accessible_scopes</strong> — discover personal, org, and team vaults the token can reach</CheckItem>
                </ul>
              </FadeIn>
            </div>
          </div>
        </Section>
      </div>

      {/* ── ENCRYPTION ── */}
      <Section>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
          <div className="min-w-0">
            <FadeIn>
              <SectionLabel>Zero-Plaintext Storage</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                Encrypted at rest — every fact, every vault
              </h2>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                Every memory is encrypted with AES-256-GCM under a unique per-vault Data Encryption Key (DEK). The DEK is wrapped by a server-side Key Encryption Key in environment variables — the database alone can never decrypt anything. Unwrapped DEKs exist only in ephemeral V8 worker memory for the duration of a single request.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  ["Envelope Encryption", "DEK per vault, KEK in env"],
                  ["AES-256-GCM", "Authenticated encryption"],
                  ["Blind Index Tags", "Search without decrypting"],
                ].map(([title, sub]) => (
                  <div key={title} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", marginBottom: 4 }}>{title}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{sub}</div>
                  </div>
                ))}
              </div>
            </FadeIn>
          </div>
          <div className="min-w-0 overflow-hidden">
            <FadeIn delay={150}>
              <EncryptionMockup />
            </FadeIn>
          </div>
        </div>
      </Section>

      {/* ── VERIFIABLE PROOFS ── */}
      <Section>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
          <div className="min-w-0">
            <FadeIn>
              <SectionLabel>Compliance & Auditability</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                Cryptographic Merkle Snapshots for Compliance Audits
              </h2>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                Every batch memory commit creates an immutable Merkle tree snapshot binding all active memory ciphertexts. Compliance officers can verify that a specific memory existed in the vault at a specific point in time—without decryption keys, vault access, or exposing plaintext. Single-character tampering is immediately detected.
              </p>
              <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <CheckItem>SHA-256 Merkle trees guarantee tamper detection—one bit change fails verification</CheckItem>
                <CheckItem>Snapshot metadata binding prevents timestamp forgery and memory count manipulation</CheckItem>
                <CheckItem>Proofs are cryptographically self-contained—no vault access required for verification</CheckItem>
                <CheckItem>O(log n) proof generation and verification even for vaults with 1M+ memories</CheckItem>
                <CheckItem>Perfect for SOC2 control audits, GDPR retention verification, and breach investigations</CheckItem>
                <CheckItem>Web Crypto API only—zero external dependencies, stays under Cloudflare 1MB limit</CheckItem>
              </ul>
            </FadeIn>
          </div>
          <div className="min-w-0">
            <FadeIn delay={150}>
              <div style={{ background: "linear-gradient(135deg, rgba(168,85,247,0.06) 0%, rgba(139,92,246,0.02) 100%)", border: "1px solid rgba(168,85,247,0.15)", borderRadius: 12, padding: 32 }}>
                <div style={{ fontFamily: "monospace", fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
                  <div style={{ color: "var(--accent)", marginBottom: 12 }}>
                    <span style={{ color: "var(--text-muted)" }}>POST /api/verify-proof</span>
                  </div>
                  <div style={{ color: "var(--text-muted)", marginBottom: 8 }}>
                    {`{`}
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--text-muted)", marginBottom: 3 }}>
                    <span style={{ color: "var(--accent)" }}>memoryHash</span>: "abc123...",
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--text-muted)", marginBottom: 3 }}>
                    <span style={{ color: "var(--accent)" }}>snapshotRoot</span>: "def456...",
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--text-muted)", marginBottom: 3 }}>
                    <span style={{ color: "var(--accent)" }}>proofPath</span>: [ ... ],
                  </div>
                  <div style={{ color: "var(--text-muted)", marginBottom: 12 }}>
                    {`}`}
                  </div>
                  <div style={{ color: "var(--text-muted)", marginBottom: 8, paddingTop: 12, borderTop: "1px solid rgba(168,85,247,0.2)" }}>
                    {`// Response`}
                  </div>
                  <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>
                    {`{`}
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--accent)", marginBottom: 3 }}>
                    <span style={{ color: "var(--text-muted)" }}>valid</span>: <span style={{ color: "#10b981" }}>true</span>,
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--accent)", marginBottom: 3 }}>
                    <span style={{ color: "var(--text-muted)" }}>memoryExists</span>: <span style={{ color: "#10b981" }}>true</span>,
                  </div>
                  <div style={{ marginLeft: 16, color: "var(--accent)" }}>
                    <span style={{ color: "var(--text-muted)" }}>snapshotIntegrity</span>: <span style={{ color: "#10b981" }}>true</span>
                  </div>
                  <div style={{ color: "var(--text-muted)" }}>
                    {`}`}
                  </div>
                </div>
              </div>
            </FadeIn>
          </div>
        </div>
      </Section>

      {/* ── GOVERNANCE & REVIEWS ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
        <Section>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
            <div className="min-w-0 overflow-hidden">
              <FadeIn delay={150}>
                <ReviewQueueMockup />
              </FadeIn>
            </div>
            <div className="min-w-0">
              <FadeIn>
                <SectionLabel>Governance &amp; Isolation</SectionLabel>
                <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                  Isolated Client Vaults, Cascade Quarantine &amp; Recommendation Queue
                </h2>
                <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                  No agent can cross client boundaries or mutate a vault without human sign-off. Agent{" "}
                  <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>update_memory</code>{" "}
                  and{" "}
                  <code style={{ fontFamily: "monospace", fontSize: 13, color: "var(--accent)" }}>delete_memory</code>{" "}
                  calls enter the Recommendation Queue — while Cascade Rule Quarantine flags downstream dependencies and PR Policy Gatekeeper blocks drift before merge.
                </p>
                <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                  <CheckItem>Color-coded review cards: red for deletions, blue for edits, amber for contradictions</CheckItem>
                  <CheckItem>Contradiction detection: Llama 3.3-70B flags conflicting facts as amber archive recommendations</CheckItem>
                  <CheckItem>Authoritative org memories always take precedence over personal context</CheckItem>
                  <CheckItem>Full version history with rollback — every change timestamped and actor-attributed</CheckItem>
                  <CheckItem>Passing <code style={{ fontFamily: "monospace", fontSize: 12, color: "var(--accent)" }}>confirm: true</code> has zero effect on agent tokens — queue is mandatory</CheckItem>
                </ul>
              </FadeIn>
            </div>
          </div>
        </Section>
      </div>

      {/* ── API TOKENS & ABAC ── */}
      <Section>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
          <div className="min-w-0">
            <FadeIn>
              <SectionLabel>API Security</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                Fine-grained ABAC — so your debug bot can't read financials
              </h2>
              <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                Generate scoped Bearer tokens with per-tool permission bitmasks. Agent tokens carry ABAC policies that restrict which memory categories and tags an autonomous agent can read or write — enforced at both the SQL query layer and the Vectorize metadata layer. Encrypted data for off-limits categories is never decrypted.
              </p>
              <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                <CheckItem>PBKDF2-HMAC-SHA256 at 100k iterations — GPU brute-force resistant even on DB leak</CheckItem>
                <CheckItem>Token shown only once at creation; prefix-indexed for sub-millisecond auth lookups at scale</CheckItem>
                <CheckItem><strong style={{ color: "var(--text)" }}>Human tokens:</strong> per-tool bitmask (recall, commit, update, delete)</CheckItem>
                <CheckItem><strong style={{ color: "var(--text)" }}>Agent tokens:</strong> ABAC category filters, tag allowlist/denylist, credential vault gate</CheckItem>
                <CheckItem><strong style={{ color: "var(--text)" }}>#confidential tag:</strong> triggers JIT access request — Slack notification with one-click approval, 15-min token</CheckItem>
                <CheckItem>Instant token revocation; full audit log entry on every MCP call</CheckItem>
              </ul>
            </FadeIn>
          </div>
          <div className="min-w-0 overflow-hidden">
            <FadeIn delay={150}>
              <TokenMockup />
            </FadeIn>
          </div>
        </div>
      </Section>

      {/* ── MEMORY TEMPLATES ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
        <Section>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-14 items-center">
            <div className="min-w-0 overflow-hidden">
              <FadeIn delay={150}>
                <div style={{ animation: "float 6s ease-in-out infinite" }}>
                  <MemoryTemplatesMockup />
                </div>
              </FadeIn>
            </div>
            <div className="min-w-0">
              <FadeIn>
                <SectionLabel>Memory Templates</SectionLabel>
                <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 16 }}>
                  Standardize guidelines, security policies, and runbooks in minutes
                </h2>
                <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 24 }}>
                  Accelerate workspace onboarding. Locker ships pre-built memory templates for DevOps, CI/CD, DevSecOps, SOC2 compliance, project management, and product management — ready to deploy to any org or team vault in one click.
                </p>
                <ul style={{ listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
                  <CheckItem>One-click template ingestion to personal, team, or org vault</CheckItem>
                  <CheckItem>Pre-built: DevOps runbooks, CI/CD workflows, Docker security, SOC2 controls, GDPR targets</CheckItem>
                  <CheckItem>Save custom templates from your own stack wizard output for team reuse</CheckItem>
                  <CheckItem>Template variables and system properties for parameterized configs</CheckItem>
                </ul>
              </FadeIn>
            </div>
          </div>
        </Section>
      </div>

      {/* ── HOW IT WORKS ── */}
      <Section>
        <div style={{ textAlign: "center", marginBottom: 56 }}>
          <FadeIn>
            <SectionLabel>How It Works</SectionLabel>
            <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2 }}>
              From stack wizard to active AI context in minutes
            </h2>
          </FadeIn>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
          <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
            <Step num="1" title="Build or Import Context" desc="Run the Tech Stack Wizard to generate agent configs, ingest pre-built memory templates, paste chatbot exports, or register GitHub/Linear webhooks to auto-commit on PR merge or ticket completion." delay={0} />
            <Step num="2" title="DLP Scan, Encrypt & Graph-Enrich" desc="Every write passes through entropy-based DLP (secrets, PII, adversarial content) and AI sanitization before AES-256-GCM encryption. Workers AI simultaneously extracts entity nodes and relationship edges into the GraphRAG knowledge graph." delay={100} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
            <Step num="3" title="Bind Universal MCP Endpoint" desc="Connect your vault to Cursor, Claude Code, Copilot, Gemini CLI, Windsurf, or any other MCP client via OAuth or a scoped Bearer token. No sidecar processes — pure HTTP transport." delay={200} />
            <Step num="4" title="Execute with Precise, Governed Context" desc="IDE agents recall hybrid-ranked, graph-expanded context on every prompt cycle. Contradictions surface in the Conflicts Hub. Stale memories are flagged. Agent mutations wait in the approval queue." delay={300} />
          </div>
        </div>
      </Section>

      {/* ── FEATURE CARDS ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
        <Section>
          <div style={{ textAlign: "center", marginBottom: 48 }}>
            <FadeIn>
              <SectionLabel>Core Features</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2 }}>
                Built for AI-Native Engineering Orgs
              </h2>
            </FadeIn>
          </div>
          <FeatureFilter />
        </Section>
      </div>

      {/* ── PLATFORMS ── */}
      <Section style={{ textAlign: "center" }}>
        <FadeIn>
          <SectionLabel>Supported Clients</SectionLabel>
          <h2 style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 8 }}>
            Integrates with your active AI toolchain
          </h2>
          <p style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 36, maxWidth: 640, margin: "0 auto 36px" }}>
            Native HTTP transport for Antigravity, OpenAI Codex, Gemini CLI, Windsurf, Zed, Amp, Kiro, and Kilo Code. mcp-remote bridge for Claude Desktop, Cursor, Cline, Continue, VS Code, and GitHub Copilot. OAuth passthrough for claude.ai and all Claude Code surfaces.
          </p>
        </FadeIn>
        <PlatformScroller />
        <FadeIn delay={400}>
          <div style={{ marginTop: 32 }}>
            <Link to="/docs" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "10px 22px", background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text-muted)", fontSize: 13, fontWeight: 500, borderRadius: 8, textDecoration: "none", transition: "border-color 0.15s, color 0.15s" }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--accent)"; (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLElement).style.color = "var(--text-muted)"; }}
            >
              View connection docs →
            </Link>
          </div>
        </FadeIn>
      </Section>

      {/* ── USE CASES ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
        <Section>
          <div style={{ textAlign: "center", marginBottom: 48 }}>
            <FadeIn>
              <SectionLabel>Use Cases</SectionLabel>
              <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2 }}>
                Designed for engineering, DevOps, security, and project governance
              </h2>
            </FadeIn>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {[
              {
                title: "Software Engineers",
                desc: "Generate .cursorrules and CLAUDE.md dynamically from your stack wizard. Keep coding standards, API rules, and project context aligned across every AI assistant — import existing context from ChatGPT, Claude, Gemini, and more in minutes.",
                icon: <IconCode />,
              },
              {
                title: "DevOps & Infrastructure",
                desc: "Maintain memory templates for CI/CD pipelines, Docker security policies, and deployment runbooks. Register GitHub and Linear webhooks to auto-commit PR summaries and ticket learnings to the team vault. Use the PR Policy Gatekeeper to block banned dependencies and architectural drift before they ever merge.",
                icon: <IconDevOps />,
              },
              {
                title: "Security & Compliance",
                desc: "Enforce SOC2 controls and GDPR rulesets in authoritative org scopes. DLP quarantine catches secrets before they persist. ABAC agent policies prevent scope leakage. Audit logs track every MCP call with IP and user-agent. Cryptographic Merkle snapshots prove memory existence at specific times for compliance audits.",
                icon: <IconCompliance />,
              },
              {
                title: "Technical Project Managers",
                desc: "Review and approve agent rule updates via the Recommendation Queue. Sync product roadmap context and backlog definitions to team agent configs. Track stale context and resolve contradictions before they mislead the team's AI tools.",
                icon: <IconCalendar />,
              },
            ].map(({ title, desc, icon }) => (
              <FadeIn key={title}>
                <div style={{ background: "linear-gradient(135deg, rgba(168,85,247,0.03) 0%, rgba(139,92,246,0.01) 100%)", border: "1px solid rgba(168,85,247,0.12)", borderRadius: 12, padding: "24px 20px" }}>
                  <div style={{ marginBottom: 12 }}>{icon}</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>{title}</div>
                  <div style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6 }}>{desc}</div>
                </div>
              </FadeIn>
            ))}
          </div>
        </Section>
      </div>

      {/* ── PLAN TIERS ── */}
      <Section id="pricing" style={{ textAlign: "center" }}>
        <FadeIn>
          <SectionLabel>Pricing</SectionLabel>
          <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", lineHeight: 1.2, marginBottom: 8 }}>
            Transparent SaaS pricing for engineering teams
          </h2>
          <p style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 48, maxWidth: 560, margin: "0 auto 48px" }}>
            Start with a $0 Sandbox vault. Upgrade for multi-client isolation, Cascade Rule Quarantine, Recommendation Queue, PR Policy Gatekeeper, and Merkle Audit Snapshots.
          </p>
        </FadeIn>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 mb-10 text-left">
          {[
            {
              name: "Sandbox",
              price: "$0",
              cadence: "forever",
              badge: "Evaluation",
              desc: "Solo evaluation of governed MCP context and CLI rule syncing.",
              features: [
                "1 isolated vault (500 rules)",
                "2,000 MCP recalls / month",
                "AES-256-GCM envelope encryption",
                "npx locker-sync CLI & 3 tokens",
              ],
              cta: "Start Free Sandbox",
              to: "/signup" as const,
              highlight: false,
            },
            {
              name: "Team & Agency Core",
              price: "$29",
              cadence: "per seat / month",
              badge: "Most Popular",
              desc: "Multi-client isolation and human-in-the-loop governance for agencies & teams.",
              features: [
                "Isolated Client Vaults (up to 10 orgs)",
                "Cascade Rule Quarantine & DLP",
                "Recommendation Queue approvals",
                "ABAC agent tokens & audit logs",
              ],
              cta: "Launch Team Core",
              to: "/signup" as const,
              highlight: true,
            },
            {
              name: "Scale & Compliance",
              price: "$59",
              cadence: "per seat / month",
              badge: "SOC 2 Ready",
              desc: "Automated CI/CD policy enforcement and verifiable compliance proofs.",
              features: [
                "Everything in Team & Agency Core",
                "PR Policy Gatekeeper (/api/cicd)",
                "Merkle Audit Snapshots & proofs",
                "GraphRAG + GitHub/Linear/Slack",
              ],
              cta: "Get Scale & Compliance",
              to: "/signup" as const,
              highlight: false,
            },
            {
              name: "Enterprise BYOC",
              price: "Custom",
              cadence: "annual contract",
              badge: "Dedicated",
              desc: "Bring Your Own Cloud / Key with enforced enterprise SSO and SLAs.",
              features: [
                "Everything in Scale & Compliance",
                "BYOK / BYOC deployment isolation",
                "SAML 2.0 & OIDC enforced SSO",
                "Custom retention & dedicated SLA",
              ],
              cta: "Contact Sales",
              to: "/pricing" as const,
              highlight: false,
            },
          ].map((tier) => (
            <div
              key={tier.name}
              style={{
                background: tier.highlight ? "linear-gradient(160deg, rgba(168,85,247,0.10) 0%, var(--surface) 100%)" : "var(--surface)",
                border: tier.highlight ? "1px solid var(--accent)" : "1px solid var(--border)",
                borderRadius: 14,
                padding: "24px 20px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text)" }}>{tier.name}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", padding: "3px 8px", borderRadius: 999, background: tier.highlight ? "var(--accent)" : "var(--accent-dim)", color: tier.highlight ? "#fff" : "var(--accent)" }}>
                    {tier.badge}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 10 }}>
                  <span style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)" }}>{tier.price}</span>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{tier.cadence}</span>
                </div>
                <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5, marginBottom: 18 }}>
                  {tier.desc}
                </p>
                <ul style={{ listStyle: "none", padding: 0, margin: "0 0 24px 0", display: "flex", flexDirection: "column", gap: 8 }}>
                  {tier.features.map((feat) => (
                    <CheckItem key={feat}>{feat}</CheckItem>
                  ))}
                </ul>
              </div>
              <Link
                to={tier.to}
                style={{
                  display: "block",
                  textAlign: "center",
                  padding: "10px 14px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  textDecoration: "none",
                  background: tier.highlight ? "var(--accent)" : "transparent",
                  color: tier.highlight ? "#fff" : "var(--text)",
                  border: tier.highlight ? "1px solid var(--accent)" : "1px solid var(--border)",
                }}
              >
                {tier.cta}
              </Link>
            </div>
          ))}
        </div>
        <FadeIn>
          <Link to="/pricing" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "10px 22px", background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text-muted)", fontSize: 13, fontWeight: 500, borderRadius: 8, textDecoration: "none", transition: "border-color 0.15s, color 0.15s" }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--accent)"; (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLElement).style.color = "var(--text-muted)"; }}
          >
            View full pricing &amp; feature comparison →
          </Link>
        </FadeIn>
      </Section>

      {/* ── CTA ── */}
      <div style={{ background: "var(--surface)", borderTop: "1px solid var(--border)" }}>
        <div className="mx-auto w-full px-6 py-12 md:py-20 text-center" style={{ maxWidth: "600px" }}>
          <FadeIn>
            <div style={{ width: 56, height: 56, borderRadius: 16, background: "var(--accent-dim)", border: "1px solid rgba(168,85,247,0.35)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 24px" }}>
              <LockerPadlock size={24} />
            </div>
            <h2 style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.03em", color: "var(--text)", marginBottom: 14 }}>
              Deploy Governed AI Context Control
            </h2>
            <p style={{ fontSize: 15, color: "var(--text-muted)", lineHeight: 1.7, marginBottom: 32 }}>
              Provision isolated Client Vaults in seconds. Enforce Cascade Rule Quarantine, Recommendation Queue approvals, PR Policy Gatekeeper checks, and Merkle Audit Snapshots across your engineering org.
            </p>
            <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
              <Link to="/signup" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 28px", background: "var(--accent)", color: "#fff", fontWeight: 700, fontSize: 14, borderRadius: 10, textDecoration: "none", transition: "background 0.15s" }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--accent-hover)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--accent)"; }}
              >
                Start Free Sandbox
              </Link>
              <Link to="/docs" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 24px", background: "transparent", color: "var(--text-muted)", fontWeight: 600, fontSize: 14, borderRadius: 10, border: "1px solid var(--border)", textDecoration: "none", transition: "border-color 0.15s, color 0.15s" }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--accent)"; (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.borderColor = "var(--border)"; (e.currentTarget as HTMLElement).style.color = "var(--text-muted)"; }}
              >
                Read the Docs →
              </Link>
            </div>
          </FadeIn>
        </div>
      </div>

      {/* ── FOOTER ── */}
      <footer style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", padding: "40px 24px", textAlign: "center" }}>
        <div style={{ maxWidth: 960, margin: "0 auto", fontSize: 12, color: "var(--text-muted)" }}>
          <div style={{ marginBottom: 16 }}>
            <Link to="/docs" style={{ color: "var(--accent)", textDecoration: "none", marginRight: 24, fontSize: 13 }}>
              API Docs
            </Link>
            <Link to="/pricing" style={{ color: "var(--accent)", textDecoration: "none", marginRight: 24, fontSize: 13 }}>
              Pricing
            </Link>
            <a href="https://modelcontextprotocol.io" target="_blank" rel="noreferrer" style={{ color: "var(--accent)", textDecoration: "none", marginRight: 24 }}>
              MCP Spec
            </a>
          </div>
          <p style={{ margin: "8px 0 0 0" }}>
            Governed AI context &amp; client isolation for engineering teams. Built on Cloudflare Workers.
          </p>
        </div>
      </footer>
    </div>
  );
}
