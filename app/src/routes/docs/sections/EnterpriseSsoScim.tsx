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

export default function EnterpriseSsoScim({ origin }: SectionProps) {
  const setupSteps = [
    {
      step: "1",
      title: "Open Organization → Security",
      text: "Ensure your organization is on Scale / Compliance or Enterprise BYOC (enterpriseSSO feature enabled). Navigate to Team Space → Security.",
    },
    {
      step: "2",
      title: "Configure Verified Email Domains",
      text: "Add your corporate email domains (e.g. acme.com). Verified domains route matching users directly to WorkOS SSO at sign-in.",
    },
    {
      step: "3",
      title: "Launch the WorkOS Admin Portal",
      text: "Use 'Configure SSO in WorkOS Portal' for SAML 2.0 / OIDC (Okta, Microsoft Entra ID, Google Workspace, PingOne) and 'Configure SCIM in WorkOS Portal' for Directory Sync.",
    },
    {
      step: "4",
      title: "Map IdP Groups & Root Access Group",
      text: "Map IdP groups to Locker teams (idp_group_id=team_uuid) and optionally set a SCIM Root Access Group ID.",
    },
    {
      step: "5",
      title: "Enforce SSO (Optional)",
      text: "Enable 'Enforce SSO' to block password sign-in for verified corporate domains.",
    },
  ];

  return (
    <div>
      <SectionTitle>Enterprise SSO &amp; SCIM Directory Sync</SectionTitle>
      <Lead>
        Locker integrates with Okta, Microsoft Entra ID, Google Workspace, and other enterprise
        IdPs via a Workers-native WorkOS client (fetch + Web Crypto), Better Auth SSO plugin, and
        verified SCIM webhooks.
      </Lead>

      <SubHeading>Setup via WorkOS Admin Portal</SubHeading>
      <StepList items={setupSteps} />

      <SubHeading>Deprovisioning &amp; Instant Revocation Semantics</SubHeading>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16, marginBottom: 28 }}>
        <Card accent="purple">
          <CardTitle>Team-Level Group Removal</CardTitle>
          <CardBody>
            Removing a user from a mapped IdP group immediately removes them from the corresponding
            Locker team, blocks live <code>/api/mcp</code> vault access via real-time{" "}
            <code>teamMembers</code> checks, and revokes team-scoped API tokens and pending JIT grants.
          </CardBody>
        </Card>
        <Card accent="blue">
          <CardTitle>Org-Level / Root Group Revocation</CardTitle>
          <CardBody>
            Setting a user to <code>inactive</code>/<code>suspended</code> in the IdP or removing
            them from the optional <code>scimRootGroupId</code> immediately revokes all Better Auth
            sessions, OAuth 2.1 access/refresh tokens, org/team API tokens, and JIT grants.
          </CardBody>
        </Card>
        <Card accent="purple">
          <CardTitle>Audit Integrity &amp; Reactivation</CardTitle>
          <CardBody>
            Deprovisioned users are soft-deactivated in <code>sso_directory_links</code> rather than
            hard-deleted, preserving historical Merkle audit snapshots and control-plane logs.
            Re-adding the user in the IdP cleanly reactivates their link by <code>idp_id</code>.
          </CardBody>
        </Card>
      </div>

      <SubHeading>BYOC / Self-Hosted Configuration</SubHeading>
      <p style={{ color: "var(--text-muted)", fontSize: 13, lineHeight: 1.6, marginBottom: 12 }}>
        Configure the following Cloudflare Worker secrets and point your WorkOS Dashboard webhook
        delivery to <code>{origin}/api/webhooks/workos</code> (verified via{" "}
        <code>WorkOS-Signature</code> HMAC-SHA256 with 3-minute replay tolerance and event
        deduplication):
      </p>
      <CodeBlock label="Required Cloudflare Worker Environment Variables">
        {`WORKOS_API_KEY=sk_live_...
WORKOS_CLIENT_ID=client_...
WORKOS_WEBHOOK_SECRET=whsec_...
# Webhook Endpoint:
POST ${origin}/api/webhooks/workos`}
      </CodeBlock>
    </div>
  );
}
