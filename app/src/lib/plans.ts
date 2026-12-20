export type PlanId = "sandbox" | "team" | "team_comp" | "scale" | "enterprise";

export type BillingInterval = "monthly" | "annual";

export type PlanLimits = {
  maxMemories: number;
  maxMonthlyRecalls: number;
  maxMonthlyCommits: number;
  maxMonthlyTokens: number;
  maxApiTokens: number;
  maxVaults: number;
  maxOrgMembers: number;
  maxTeams: number;
  maxTeamMembers: number;
  auditRetentionDays: number;
};

export type PlanFeatures = {
  coreVault: boolean;
  semanticSearch: boolean;
  apiAccess: boolean;
  cliTool: boolean;
  basicDlp: boolean;
  conflictDetection: boolean;
  memoryHealth: boolean;
  bulkExport: boolean;
  organizations: boolean;
  teams: boolean;
  sharedVault: boolean;
  isolatedClientVaults: boolean;
  cascadeInvalidation: boolean;
  recommendationQueue: boolean;
  webhooks: boolean;
  prGatekeeper: boolean;
  auditLogs: boolean;
  usageAnalytics: boolean;
  customProjectKeys: boolean;
  crossWorkspaceSearch: boolean;
  knowledgeGraph: boolean;
  priorityAI: boolean;
  deepRecall70B: boolean;
  advancedSecurityControls: boolean;
  byokEncryption: boolean;
  vaultOffboarding: boolean;
  wipeCertificates: boolean;
  merkleAuditSnapshots: boolean;
  customAbacPolicies: boolean;
  siemExport: boolean;
  enterpriseSSO: boolean;
  scimProvisioning: boolean;
  byocSelfHosted: boolean;
  dedicatedSupport: boolean;
};

export type Plan = {
  id: PlanId;
  label: string;
  price: string;
  priceNote: string;
  monthlyPricePerSeat: number | null;
  annualPricePerSeat: number | null;
  available: boolean;
  limits: PlanLimits;
  features: PlanFeatures;
  badge?: string;
};

const TEAM_LIMITS: PlanLimits = {
  maxMemories: Infinity,
  maxMonthlyRecalls: Infinity,
  maxMonthlyCommits: Infinity,
  maxMonthlyTokens: Infinity,
  maxApiTokens: 50,
  maxVaults: Infinity,
  maxOrgMembers: Infinity,
  maxTeams: Infinity,
  maxTeamMembers: Infinity,
  auditRetentionDays: 90,
};

const TEAM_FEATURES: PlanFeatures = {
  coreVault: true,
  semanticSearch: true,
  apiAccess: true,
  cliTool: true,
  basicDlp: true,
  conflictDetection: true,
  memoryHealth: true,
  bulkExport: true,
  organizations: true,
  teams: true,
  sharedVault: true,
  isolatedClientVaults: true,
  cascadeInvalidation: true,
  recommendationQueue: true,
  webhooks: true,
  prGatekeeper: true,
  auditLogs: true,
  usageAnalytics: true,
  customProjectKeys: true,
  crossWorkspaceSearch: true,
  knowledgeGraph: true,
  priorityAI: false,
  deepRecall70B: false,
  advancedSecurityControls: true,
  byokEncryption: false,
  vaultOffboarding: false,
  wipeCertificates: false,
  merkleAuditSnapshots: false,
  customAbacPolicies: false,
  siemExport: false,
  enterpriseSSO: false,
  scimProvisioning: false,
  byocSelfHosted: false,
  dedicatedSupport: false,
};

export const PLANS: Record<PlanId, Plan> = {
  sandbox: {
    id: "sandbox",
    label: "Sandbox",
    price: "$0",
    priceNote: "Forever",
    monthlyPricePerSeat: 0,
    annualPricePerSeat: 0,
    available: true,
    limits: {
      maxMemories: 1000,
      maxMonthlyRecalls: Infinity,
      maxMonthlyCommits: Infinity,
      maxMonthlyTokens: Infinity,
      maxApiTokens: 5,
      maxVaults: 1,
      maxOrgMembers: 2,
      maxTeams: 1,
      maxTeamMembers: 2,
      auditRetentionDays: 7,
    },
    features: {
      coreVault: true,
      semanticSearch: true,
      apiAccess: true,
      cliTool: true,
      basicDlp: true,
      conflictDetection: true,
      memoryHealth: true,
      bulkExport: true,
      organizations: true,
      teams: false,
      sharedVault: true,
      isolatedClientVaults: false,
      cascadeInvalidation: false,
      recommendationQueue: false,
      webhooks: false,
      prGatekeeper: false,
      auditLogs: true,
      usageAnalytics: false,
      customProjectKeys: false,
      crossWorkspaceSearch: false,
      knowledgeGraph: false,
      priorityAI: false,
      deepRecall70B: false,
      advancedSecurityControls: false,
      byokEncryption: false,
      vaultOffboarding: false,
      wipeCertificates: false,
      merkleAuditSnapshots: false,
      customAbacPolicies: false,
      siemExport: false,
      enterpriseSSO: false,
      scimProvisioning: false,
      byocSelfHosted: false,
      dedicatedSupport: false,
    },
  },
  team: {
    id: "team",
    label: "Team / Agency Core",
    price: "$29",
    priceNote: "per seat / month",
    monthlyPricePerSeat: 29,
    annualPricePerSeat: 24,
    available: true,
    badge: "Most Popular",
    limits: { ...TEAM_LIMITS },
    features: { ...TEAM_FEATURES },
  },
  team_comp: {
    id: "team_comp",
    label: "Team / Agency Core (Comp)",
    price: "Complimentary",
    priceNote: "Admin granted",
    monthlyPricePerSeat: null,
    annualPricePerSeat: null,
    available: false,
    limits: { ...TEAM_LIMITS },
    features: { ...TEAM_FEATURES },
  },
  scale: {
    id: "scale",
    label: "Scale / Compliance",
    price: "$59",
    priceNote: "per seat / month",
    monthlyPricePerSeat: 59,
    annualPricePerSeat: 49,
    available: true,
    badge: "SOC 2 Ready",
    limits: {
      maxMemories: Infinity,
      maxMonthlyRecalls: Infinity,
      maxMonthlyCommits: Infinity,
      maxMonthlyTokens: Infinity,
      maxApiTokens: Infinity,
      maxVaults: Infinity,
      maxOrgMembers: Infinity,
      maxTeams: Infinity,
      maxTeamMembers: Infinity,
      auditRetentionDays: 365,
    },
    features: {
      ...TEAM_FEATURES,
      priorityAI: true,
      deepRecall70B: true,
      byokEncryption: true,
      vaultOffboarding: true,
      wipeCertificates: true,
      merkleAuditSnapshots: true,
      customAbacPolicies: true,
      siemExport: true,
      enterpriseSSO: true,
      scimProvisioning: true,
    },
  },
  enterprise: {
    id: "enterprise",
    label: "Enterprise BYOC",
    price: "Custom",
    priceNote: "Self-hosted FSL-1.1 Cloudflare",
    monthlyPricePerSeat: null,
    annualPricePerSeat: null,
    available: true,
    limits: {
      maxMemories: Infinity,
      maxMonthlyRecalls: Infinity,
      maxMonthlyCommits: Infinity,
      maxMonthlyTokens: Infinity,
      maxApiTokens: Infinity,
      maxVaults: Infinity,
      maxOrgMembers: Infinity,
      maxTeams: Infinity,
      maxTeamMembers: Infinity,
      auditRetentionDays: Infinity,
    },
    features: {
      ...TEAM_FEATURES,
      priorityAI: true,
      deepRecall70B: true,
      byokEncryption: true,
      vaultOffboarding: true,
      wipeCertificates: true,
      merkleAuditSnapshots: true,
      customAbacPolicies: true,
      siemExport: true,
      enterpriseSSO: true,
      scimProvisioning: true,
      byocSelfHosted: true,
      dedicatedSupport: true,
    },
  },
};

export const PLAN_ORDER: PlanId[] = ["sandbox", "team", "team_comp", "scale", "enterprise"];

/** Plans shown in self-serve billing/pricing UIs — excludes admin-only comp tier. */
export const SELF_SERVE_PLAN_ORDER: PlanId[] = ["sandbox", "team", "scale", "enterprise"];

export function planAtLeast(planA: PlanId, planB: PlanId): boolean {
  return PLAN_ORDER.indexOf(planA) >= PLAN_ORDER.indexOf(planB);
}

export function planHasFeature(planId: PlanId, feature: keyof PlanFeatures): boolean {
  return PLANS[planId].features[feature];
}

export function getPlanLimits(planId: PlanId): PlanLimits {
  return PLANS[planId].limits;
}

export function getAuditRetentionDays(planId: PlanId): number {
  return PLANS[planId].limits.auditRetentionDays;
}

/**
 * Resolves stored/legacy plan identifiers into the canonical SaaS PlanId.
 * Legacy mappings:
 *   "free"          -> "sandbox"
 *   "business"      -> "team"
 *   "agency"        -> "team"
 *   "business_comp" -> "team_comp"
 *   "byoc"          -> "enterprise"
 */
export function resolvePlan(raw: string | null | undefined): PlanId {
  switch (raw) {
    case "sandbox":
    case "free":
      return "sandbox";
    case "team":
    case "business":
    case "agency":
      return "team";
    case "team_comp":
    case "business_comp":
      return "team_comp";
    case "scale":
      return "scale";
    case "enterprise":
    case "byoc":
      return "enterprise";
    default:
      return "sandbox";
  }
}

export function getRequiredPlanForFeature(feature: keyof PlanFeatures): PlanId {
  for (const planId of SELF_SERVE_PLAN_ORDER) {
    if (PLANS[planId].features[feature]) return planId;
  }
  return "enterprise";
}

export function getPlanSeatPrice(planId: PlanId, interval: BillingInterval): number | null {
  const plan = PLANS[planId];
  return interval === "annual" ? plan.annualPricePerSeat : plan.monthlyPricePerSeat;
}

/** Returns true if the plan has Team/Agency-level features or above (paid or comp). */
export function isTeamOrAbove(planId: PlanId): boolean {
  return planId !== "sandbox";
}

/** Backwards-compatible alias for isTeamOrAbove. */
export const isBusinessOrAbove = isTeamOrAbove;

/** Returns true if the plan has Scale/Compliance-level features or above. */
export function isScaleOrAbove(planId: PlanId): boolean {
  return planId === "scale" || planId === "enterprise";
}

/** Returns true if the plan is self-serve billed via Stripe. */
export function isStripeBilled(planId: PlanId): boolean {
  return planId === "team" || planId === "scale";
}

/**
 * Checks whether an Enterprise BYOC self-hosted FSL-1.1 license flag is present
 * in the Worker environment.
 */
export function isEnterpriseByocLicensed(
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null } | null
): boolean {
  const raw = env?.ENTERPRISE_BYOC_LICENSE?.trim();
  if (!raw || raw.toLowerCase() === "false" || raw === "0") return false;
  return true;
}

export const FEATURE_DESCRIPTIONS: Record<keyof PlanFeatures, { label: string; description: string }> = {
  coreVault: {
    label: "Encrypted Memory Vault",
    description: "AES-256-GCM encrypted memories with semantic search and MCP recall",
  },
  semanticSearch: {
    label: "Fast MCP Recall",
    description: "Sub-second hybrid semantic + blind-index recall for AI coding agents",
  },
  apiAccess: {
    label: "MCP API Access",
    description: "Integrate memories with your CLI tools and AI agents",
  },
  cliTool: {
    label: "locker-sync CLI",
    description: "Sync engineering rules and context across repos with locker-sync init",
  },
  basicDlp: {
    label: "Basic DLP",
    description: "Automatic secret & credential detection before memory persistence",
  },
  conflictDetection: {
    label: "Conflict Detection",
    description: "Automatic detection and resolution of memory conflicts",
  },
  memoryHealth: {
    label: "Memory Health Dashboard",
    description: "Monitor memory freshness, staleness, and consistency metrics",
  },
  bulkExport: {
    label: "Bulk Export",
    description: "Export all memories with cryptographic audit trail",
  },
  organizations: {
    label: "Organizations",
    description: "Create and manage organizations with role-based access control",
  },
  teams: {
    label: "Teams",
    description: "Create sub-teams within your organization with scoped vaults",
  },
  sharedVault: {
    label: "Shared Vault",
    description: "Collaborate across up to 2 users in a shared sandbox vault",
  },
  isolatedClientVaults: {
    label: "Unlimited Isolated Client Vaults",
    description: "Provision unlimited per-client encrypted vaults with strict tenant isolation",
  },
  cascadeInvalidation: {
    label: "Cascade Invalidation",
    description: "Automatically invalidate dependent memories when upstream rules change",
  },
  recommendationQueue: {
    label: "Recommendation Queue",
    description: "Human-in-the-loop approval queue for agent-proposed memory updates",
  },
  webhooks: {
    label: "GitHub & Linear Webhooks",
    description: "Automatically extract engineering decisions from merged PRs and closed tickets",
  },
  prGatekeeper: {
    label: "PR Policy Gatekeeper",
    description: "CI/CD pull-request policy enforcement against your vault's architecture rules",
  },
  auditLogs: {
    label: "Audit Logs",
    description: "Tamper-evident audit trail of memory operations (7d / 90d / 365d retention)",
  },
  usageAnalytics: {
    label: "Usage Analytics",
    description: "Track API token usage, recall counts, and commit trends",
  },
  customProjectKeys: {
    label: "Project Workspaces",
    description: "Scoped memory vaults per project or repository",
  },
  crossWorkspaceSearch: {
    label: "Cross-Workspace Search",
    description: "Search memories across authorized workspaces simultaneously",
  },
  knowledgeGraph: {
    label: "Knowledge Graph",
    description: "Interactive visualization of memory entity relationships",
  },
  priorityAI: {
    label: "Priority AI Processing",
    description: "Priority queue for AI embedding, classification, and synthesis",
  },
  deepRecall70B: {
    label: "Deep-Recall (70B) Priority Mode",
    description: "Cross-encoder reranking and 70B LLM synthesis for complex architectural recall",
  },
  advancedSecurityControls: {
    label: "Advanced Security Controls",
    description: "IP whitelisting, session management, and security policies",
  },
  byokEncryption: {
    label: "Bring Your Own Key (BYOK)",
    description: "Client-side end-to-end encryption with your own encryption keys",
  },
  vaultOffboarding: {
    label: "Client Vault Offboarding",
    description: "Structured client offboarding with verifiable DEK destruction",
  },
  wipeCertificates: {
    label: "Client Vault Cryptographic Wipe Certificates",
    description: "Signed Merkle final snapshot and verifiable cryptographic wipe attestation",
  },
  merkleAuditSnapshots: {
    label: "Merkle Audit Snapshots",
    description: "Immutable Merkle tree snapshots and cryptographic proof verification",
  },
  customAbacPolicies: {
    label: "Custom ABAC Policies",
    description: "Fine-grained attribute-based access control policies for AI agents",
  },
  siemExport: {
    label: "SIEM Webhook Export",
    description: "Stream compliance audit logs to your SIEM in real time",
  },
  enterpriseSSO: {
    label: "WorkOS SAML SSO",
    description: "SAML 2.0 single sign-on with enforced domain policies",
  },
  scimProvisioning: {
    label: "WorkOS SCIM Directory Sync",
    description: "Automated user provisioning, group mapping, and instant deprovisioning",
  },
  byocSelfHosted: {
    label: "Enterprise BYOC (Self-Hosted FSL-1.1)",
    description: "Deploy Locker inside your own Cloudflare account with FSL-1.1 Enterprise licensing",
  },
  dedicatedSupport: {
    label: "Dedicated Support",
    description: "Priority support with dedicated account management and custom SLAs",
  },
};
