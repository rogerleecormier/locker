import type { SectionProps } from "../types";
import {
  SectionTitle,
  Lead,
  SubHeading,
  Card,
  CardTitle,
  CardBody,
  StepList,
  CodeBlock,
} from "../ui";

export default function ConnectOAuth({ origin }: SectionProps) {
  const pkceSteps = [
    {
      step: "1",
      title: "Discover Protected Resource Metadata (RFC 9728)",
      text: `MCP clients query ${origin}/.well-known/oauth-protected-resource (and /.well-known/oauth-authorization-server) powered by Better Auth 1.7 + @better-auth/mcp (metadataProfile: mcp-2026-07-28).`,
    },
    {
      step: "2",
      title: "Generate PKCE Code Verifier & Challenge",
      text: "Client generates a CSPRNG code_verifier and computes code_challenge = BASE64URL(SHA-256(verifier)) (S256 only).",
    },
    {
      step: "3",
      title: "Authorize with Resource Indicator (RFC 8707)",
      text: `Client redirects to ${origin}/api/auth/oauth2/authorize with resource=${origin}/api/mcp, code_challenge_method=S256, and MCP scopes (openid:mcp:recall, openid:mcp:commit, openid:mcp:update, openid:mcp:delete).`,
    },
    {
      step: "4",
      title: "User Authenticates (Email or WorkOS SSO) & Consents",
      text: "Locker authenticates the user and records consent. Enterprise orgs with enforced SSO route directly to WorkOS.",
    },
    {
      step: "5",
      title: "Exchange Code for Token & Live Team Enforcement",
      text: `Client exchanges the code at ${origin}/api/auth/oauth2/token. On every /api/mcp call, Locker validates live organizationMembers and teamMembers rows—SCIM or admin removal blocks access immediately.`,
    },
  ];

  return (
    <div>
      <SectionTitle>Connecting Clients — OAuth</SectionTitle>
      <Lead>
        Some AI clients (like Claude.ai remote MCP) support OAuth 2.1 PKCE for authentication. Locker
        supports OAuth with strict PKCE validation to eliminate authorization code interception attacks.
      </Lead>

      <SubHeading>How OAuth PKCE works with Locker</SubHeading>
      <StepList items={pkceSteps} />

      <SubHeading>OAuth 2.1 Discovery &amp; Endpoints (Better Auth 1.7 + @better-auth/mcp)</SubHeading>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 28 }}>
        <div style={{ background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 12, padding: 18 }}>
          <span style={{ fontSize: 11, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700, display: "block", marginBottom: 8 }}>
            Protected Resource Metadata (RFC 9728)
          </span>
          <code style={{ display: "block", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "12px 14px", fontFamily: "monospace", fontSize: 12, color: "var(--text)", overflowX: "auto", whiteSpace: "nowrap" }}>
            {origin}/.well-known/oauth-protected-resource
          </code>
        </div>
        <div style={{ background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 12, padding: 18 }}>
          <span style={{ fontSize: 11, color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700, display: "block", marginBottom: 8 }}>
            Authorization Server Metadata (RFC 8414)
          </span>
          <code style={{ display: "block", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "12px 14px", fontFamily: "monospace", fontSize: 12, color: "var(--text)", overflowX: "auto", whiteSpace: "nowrap" }}>
            {origin}/.well-known/oauth-authorization-server
          </code>
        </div>
      </div>

      <SubHeading>Supported clients</SubHeading>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginBottom: 28 }}>
        <Card accent="purple">
          <CardTitle>Claude.ai Remote MCP</CardTitle>
          <CardBody>
            Claude.ai supports OAuth 2.1 PKCE natively when adding a remote MCP server. Enter the
            authorize and token endpoint URLs and Claude handles the full PKCE flow automatically.
          </CardBody>
        </Card>
        <Card accent="blue">
          <CardTitle>Any OAuth 2.1 PKCE-Compliant Client</CardTitle>
          <CardBody>
            Any client that implements the OAuth 2.1 PKCE authorization code flow can connect to
            Locker's OAuth endpoints using the URLs above.
          </CardBody>
        </Card>
      </div>

      <SubHeading>Scopes (Interactive OAuth 2.1 vs. CI/Service Tokens)</SubHeading>
      <div style={{ background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 12, padding: 18, marginBottom: 28 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <code style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, padding: "4px 10px", fontFamily: "monospace", fontSize: 12, color: "var(--accent)", flexShrink: 0 }}>openid:mcp:*</code>
          <p style={{ color: "var(--text-muted)", fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            Interactive MCP clients use granular OAuth 2.1 scopes (<code>openid:mcp:recall</code>,{" "}
            <code>openid:mcp:commit</code>, <code>openid:mcp:update</code>,{" "}
            <code>openid:mcp:delete</code>). Non-interactive CI/CD runners and{" "}
            <code>/api/cicd/gatekeeper</code> use bitmask-scoped <code>lkr_</code> CI/Service
            Bearer tokens.
          </p>
        </div>
      </div>

      <CodeBlock label="Example authorize redirect (query parameters)">
        {`response_type=code
client_id=<your-client-id>
redirect_uri=<your-redirect-uri>
code_challenge=<BASE64URL(SHA-256(verifier))>
code_challenge_method=S256
scope=mcp`}
      </CodeBlock>

      <div
        style={{
          background: "rgba(239,68,68,0.05)",
          border: "1px solid rgba(239,68,68,0.2)",
          borderRadius: 12,
          padding: 18,
          fontSize: 13,
          color: "var(--text-muted)",
          lineHeight: 1.7,
        }}
      >
        <strong style={{ color: "var(--text)", display: "block", marginBottom: 6 }}>
          Security note — CVE-2025-4144 mitigation
        </strong>
        Locker enforces strict PKCE per CVE-2025-4144 mitigation. The <code style={{ fontFamily: "monospace", fontSize: 12, color: "rgba(239,68,68,0.8)" }}>plain</code> code
        challenge method is unconditionally rejected. Only <code style={{ fontFamily: "monospace", fontSize: 12, color: "var(--accent)" }}>S256</code> is accepted.
        Authorization requests that omit <code style={{ fontFamily: "monospace", fontSize: 12, color: "var(--accent)" }}>code_challenge</code> or send
        an unsupported method receive a 400 error and are not processed.
      </div>
    </div>
  );
}
