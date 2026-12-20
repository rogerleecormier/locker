import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PricingTierGrid } from "~/components/PaywallGate";
import { useBillingData } from "~/routes/billing";

export const Route = createFileRoute("/pricing")({
  component: PricingPage,
});

function PricingPage() {
  const navigate = useNavigate();
  const { data: billing } = useBillingData();

  return (
    <div>
      <div style={{ background: "var(--surface2)", borderBottom: "1px solid var(--border)", padding: "20px 24px" }}>
        <div style={{ maxWidth: 960, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="1" x2="12" y2="23" />
              <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
            </svg>
            <h1 style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.02em", margin: 0 }}>Pricing</h1>
            <span style={{ fontSize: 11, background: "var(--accent-dim)", color: "var(--accent)", border: "1px solid rgba(168,85,247,0.3)", borderRadius: 20, padding: "2px 8px", fontWeight: 600 }}>
              Plans
            </span>
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: 13, margin: 0 }}>
            Start free in Sandbox. Upgrade for isolated client vaults, AI engineering rule governance, and PR policy enforcement.
          </p>
        </div>
      </div>
    <div style={{ maxWidth: 960, margin: "0 auto", padding: "48px 24px" }}>
      <div style={{ textAlign: "center", marginBottom: 28 }}>
        <h1 style={{ fontSize: 40, fontWeight: 800, letterSpacing: "-0.04em", color: "var(--text)", marginBottom: 12, lineHeight: 1.1 }}>
          Simple, transparent pricing
        </h1>
        <p style={{ fontSize: 16, color: "var(--text-muted)", maxWidth: 520, margin: "0 auto", lineHeight: 1.7 }}>
          Predictable per-seat pricing. Start free in Sandbox, scale with isolated client vaults, or deploy self-hosted Enterprise BYOC.
        </p>
      </div>

      <div style={{ marginBottom: 48 }}>
        <PricingTierGrid
          isLoggedIn={false}
          onSelectPlan={(planId) =>
            planId === "sandbox" ? navigate({ to: "/signup" }) : navigate({ to: "/billing" })
          }
          getUpgradesEnabled={(planId) =>
            planId === "enterprise" ? !!billing?.enableEnterprisePlans : !!billing?.enableBusinessPlans
          }
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {[
          {
            q: "How does per-seat pricing and annual billing work?",
            a: "Sandbox is $0 forever for up to 2 seats and 1 vault. Team / Agency Core is $29/seat/month ($24/seat/month billed annually — Save 17%). Scale / Compliance is $59/seat/month ($49/seat/month billed annually — Save 17%). Enterprise BYOC uses custom licensing.",
          },
          {
            q: "How do Isolated Client Vaults and D1-per-tenant separation work?",
            a: "Team / Agency Core and above support unlimited isolated client vaults. Each client vault is strictly tenant-separated with its own D1 database boundary and unique Data Encryption Key (DEK), ensuring rules, memories, and credentials never bleed across client engagements.",
          },
          {
            q: "What are the audit retention windows?",
            a: "Tamper-evident audit logs are included on every plan with retention scaled to your tier: 7 days on Sandbox, 90 days on Team / Agency Core, 365 days on Scale / Compliance, and custom or unlimited retention on Enterprise BYOC.",
          },
          {
            q: "How do PR Policy Gatekeeper and Cascade Rule Quarantine work?",
            a: "Available on Team / Agency Core and above. PR Policy Gatekeeper enforces your vault's architectural rules inside CI/CD pull requests before code merges. Cascade Rule Quarantine automatically flags and invalidates downstream dependent memories whenever an upstream rule changes.",
          },
          {
            q: "What is included with WorkOS SAML SSO, SCIM, and Wipe Certificates?",
            a: "Scale / Compliance and Enterprise BYOC include enforced WorkOS SAML 2.0 SSO, SCIM directory sync with instant MCP token revocation on user offboarding, and structured client vault offboarding with signed Merkle final snapshots and verifiable Cryptographic Wipe Certificates.",
          },
          {
            q: "How does encryption at rest, BYOK, and Enterprise BYOC work?",
            a: "Every plan encrypts stored data at rest with AES-256-GCM envelope encryption using per-vault DEKs. Scale / Compliance adds Bring Your Own Key (BYOK) client-side encryption. Enterprise BYOC lets you self-host Locker inside your own Cloudflare account under FSL-1.1 Enterprise licensing.",
          },
          {
            q: "What counts as a fast recall vs. gated Deep-Recall (70B)?",
            a: "Default recall_context calls use the fast-path hybrid pipeline (bge-m3 vector search + FTS5 + RRF + GraphRAG) with zero LLM overhead and are available on all plans. Gated Deep-Recall (70B) adds cross-encoder reranking and 70B LLM synthesis for complex architectural queries and is included on Scale / Compliance and Enterprise BYOC.",
          },
        ].map(({ q, a }) => (
          <div key={q} style={{ padding: "16px 18px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", marginBottom: 6 }}>{q}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>{a}</div>
          </div>
        ))}
      </div>

      <div style={{ textAlign: "center", marginTop: 40, padding: "24px", background: "rgba(245,158,11,0.05)", border: "1px solid rgba(245,158,11,0.2)", borderRadius: 12 }}>
        <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text)", marginBottom: 8 }}>Need self-hosted Enterprise BYOC?</div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16 }}>
          Enterprise BYOC includes FSL-1.1 self-hosted Cloudflare deployment, custom audit retention, WorkOS SAML/SCIM, BYOK encryption, Cryptographic Wipe Certificates, and dedicated support.
        </p>
        <div style={{ position: "relative", display: "inline-block" }} className="group">
          <a
            href={billing?.enableEnterprisePlans ? "mailto:enterprise@locker.rcormier.dev?subject=Enterprise%20Plan%20Inquiry" : undefined}
            onClick={!billing?.enableEnterprisePlans ? (e) => e.preventDefault() : undefined}
            style={{
              display: "inline-flex", alignItems: "center", gap: 8, padding: "10px 22px",
              background: "transparent",
              border: billing?.enableEnterprisePlans ? "1px solid rgba(245,158,11,0.4)" : "1px solid var(--border)",
              color: billing?.enableEnterprisePlans ? "#f59e0b" : "var(--text-muted)",
              fontWeight: 600, fontSize: 13, borderRadius: 8, textDecoration: "none",
              opacity: billing?.enableEnterprisePlans ? 1 : 0.5,
              cursor: billing?.enableEnterprisePlans ? "pointer" : "not-allowed",
            }}
          >
            Contact Sales →
          </a>
          {!billing?.enableEnterprisePlans && (
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 bg-surface2 border border-border rounded-lg px-3 py-2 text-xs text-text-muted shadow-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50" style={{ textAlign: "left" }}>
              Enterprise upgrades are disabled. Enable in{" "}
              <span className="text-accent font-semibold">Site Admin → Site Configuration</span>.
            </div>
          )}
        </div>
      </div>
    </div>
    </div>
  );
}
