import { eq, and, sql, gt, or } from "drizzle-orm";
import {
  organizationMembers,
  orgQuotas,
  apiTokens,
  memories,
  tokenUsages,
  teams,
  teamMembers,
  userPlans,
  oauthAccessTokensV2,
  featureOverrides,
  systemSettings,
} from "~/db/schema";
import {
  PLANS,
  resolvePlan,
  planHasFeature,
  planAtLeast,
  getRequiredPlanForFeature,
  getAuditRetentionDays,
  isEnterpriseByocLicensed,
  type PlanId,
  type PlanFeatures,
} from "~/lib/plans";

export class PlanGateError extends Error {
  constructor(
    public feature: keyof PlanFeatures,
    public requiredPlan: PlanId,
    public currentPlan: PlanId
  ) {
    super(
      `Feature '${feature}' requires the ${requiredPlan} plan or higher. Current plan: ${currentPlan}.`
    );
    this.name = "PlanGateError";
  }
}

export class PlanLimitError extends Error {
  constructor(
    public limitType: string,
    public current: number,
    public max: number,
    public plan: PlanId
  ) {
    super(`${limitType} limit reached (${current}/${max}) on the ${plan} plan.`);
    this.name = "PlanLimitError";
  }
}

/**
 * Returns the user's best plan across all contexts (personal + orgs).
 * Used for feature gating (e.g., "does this user have API tokens feature?").
 *
 * IMPORTANT for SaaS: This returns the highest plan tier the user can access.
 * For quota enforcement, use checkQuota() which respects org context.
 * For personal-vault-only limits, use checkMemoryLimit().
 *
 * Returns both planId (for feature gating) and orgId (the org that provides this plan).
 * If user is in multiple orgs, returns the highest-tier org's ID.
 */
export async function getUserEffectivePlan(
  db: any,
  userId: string,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null }
): Promise<{ planId: PlanId; orgId: string | null }> {
  if (isEnterpriseByocLicensed(env)) {
    return { planId: "enterprise", orgId: null };
  }

  const now = Date.now();

  // Check for admin feature overrides (highest priority)
  const overrideRows = await db
    .select({ planId: featureOverrides.planId })
    .from(featureOverrides)
    .where(
      and(
        eq(featureOverrides.userId, userId),
        or(
          sql`${featureOverrides.expiresAt} IS NULL`,
          gt(featureOverrides.expiresAt, now)
        )
      )
    )
    .limit(1)
    .all();

  if (overrideRows.length > 0) {
    return { planId: resolvePlan(overrideRows[0].planId), orgId: null };
  }

  // User's personal plan
  const userPlanRow = await db
    .select({ plan: userPlans.plan })
    .from(userPlans)
    .where(eq(userPlans.userId, userId))
    .limit(1)
    .all();
  const userPlan = userPlanRow[0] ? resolvePlan(userPlanRow[0].plan) : "sandbox";

  // User's org memberships (may be multiple)
  const orgRows = await db
    .select({
      orgId: organizationMembers.orgId,
      plan: orgQuotas.plan,
    })
    .from(organizationMembers)
    .leftJoin(orgQuotas, eq(orgQuotas.orgId, organizationMembers.orgId))
    .where(eq(organizationMembers.userId, userId))
    .all();

  // Pick the highest-tier plan across personal + all orgs
  let best: PlanId = userPlan;
  let bestOrgId: string | null = null;

  for (const row of orgRows) {
    const plan = resolvePlan(row.plan);
    if (planAtLeast(plan, best)) {
      best = plan;
      bestOrgId = row.orgId;
    }
  }

  return { planId: best, orgId: bestOrgId };
}

export class FeatureDisabledError extends Error {
  constructor(
    public feature: keyof PlanFeatures,
    public settingKey: string
  ) {
    super(
      `Feature '${feature}' is currently disabled by site administrator (setting: ${settingKey}).`
    );
    this.name = "FeatureDisabledError";
  }
}

export const FEATURE_SYSTEM_SETTING_KEY: Partial<Record<keyof PlanFeatures, string>> = {
  deepRecall70B: "enable_deep_recall_70b",
  prGatekeeper: "enable_pr_gatekeeper",
  vaultOffboarding: "enable_vault_offboarding",
  wipeCertificates: "enable_vault_offboarding",
  enterpriseSSO: "enable_enterprise_sso",
  scimProvisioning: "enable_enterprise_sso",
  cascadeInvalidation: "enable_cascade_invalidation",
};

/**
 * Checks whether a feature is globally enabled in `system_settings`.
 * Defaults to true if the setting row is absent.
 */
export async function isFeatureGloballyEnabled(
  db: any,
  feature: keyof PlanFeatures
): Promise<boolean> {
  const settingKey = FEATURE_SYSTEM_SETTING_KEY[feature];
  if (!settingKey) return true;
  const rows = await db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, settingKey))
    .limit(1)
    .all();
  return rows[0]?.value !== "false";
}

// ── Sitewide plan enforcement ─────────────────────────────────────────────────
async function enforceGlobalPlanRestrictions(
  db: any,
  planId: PlanId,
  orgId: string | null,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null },
  feature?: keyof PlanFeatures
): Promise<{ planId: PlanId; orgId: string | null }> {
  if (isEnterpriseByocLicensed(env)) {
    return { planId: "enterprise", orgId };
  }

  const settingRows = await db
    .select()
    .from(systemSettings)
    .all();
  const map = new Map((settingRows as any[]).map((r: any) => [r.key, r.value]));

  if (feature) {
    const settingKey = FEATURE_SYSTEM_SETTING_KEY[feature];
    if (settingKey && map.get(settingKey) === "false") {
      throw new FeatureDisabledError(feature, settingKey);
    }
  }

  const enableBusiness = map.get("enable_business_plans") !== "false";
  const enableEnterprise = map.get("enable_enterprise_plans") !== "false";

  let resolved = planId;
  if (resolved === "enterprise" && !enableEnterprise) {
    resolved = enableBusiness ? "scale" : "sandbox";
  }
  if ((resolved === "team" || resolved === "team_comp" || resolved === "scale") && !enableBusiness) {
    resolved = "sandbox";
  }

  return { planId: resolved, orgId: resolved !== planId ? null : orgId };
}

export async function requireFeature(
  db: any,
  userId: string,
  feature: keyof PlanFeatures,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null }
): Promise<{ planId: PlanId; orgId: string | null }> {
  const raw = await getUserEffectivePlan(db, userId, env);
  const { planId, orgId } = await enforceGlobalPlanRestrictions(db, raw.planId, raw.orgId, env, feature);

  if (!planHasFeature(planId, feature)) {
    throw new PlanGateError(feature, getRequiredPlanForFeature(feature), planId);
  }

  return { planId, orgId };
}

/**
 * Verify that a specific organization's plan includes `feature`.
 * Checks `org_quotas.plan` for `orgId` and applies global plan restrictions.
 */
export async function requireOrgFeature(
  db: any,
  orgId: string,
  feature: keyof PlanFeatures,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null }
): Promise<{ planId: PlanId }> {
  if (isEnterpriseByocLicensed(env)) {
    return { planId: "enterprise" };
  }

  const quotaRows = await db
    .select({ plan: orgQuotas.plan })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, orgId))
    .limit(1)
    .all();

  const rawPlan = resolvePlan(quotaRows[0]?.plan);
  const { planId } = await enforceGlobalPlanRestrictions(db, rawPlan, orgId, env, feature);

  if (!planHasFeature(planId, feature)) {
    throw new PlanGateError(feature, getRequiredPlanForFeature(feature), planId);
  }

  return { planId };
}

export async function checkVaultLimit(
  db: any,
  userId: string,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null }
): Promise<{ planId: PlanId }> {
  const { planId } = await getUserEffectivePlan(db, userId, env);
  const limits = PLANS[planId].limits;
  if (limits.maxVaults === Infinity) return { planId };

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.userId, userId),
        eq(organizationMembers.role, "owner")
      )
    )
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxVaults) {
    throw new PlanLimitError("Vaults", current, limits.maxVaults, planId);
  }
  return { planId };
}

export async function getOrgAuditRetentionDays(
  db: any,
  orgId: string,
  env?: { ENTERPRISE_BYOC_LICENSE?: string | null }
): Promise<number> {
  if (isEnterpriseByocLicensed(env)) {
    return getAuditRetentionDays("enterprise");
  }
  const quotaRows = await db
    .select({ plan: orgQuotas.plan })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, orgId))
    .limit(1)
    .all();
  return getAuditRetentionDays(resolvePlan(quotaRows[0]?.plan));
}

export async function checkMemoryLimit(
  db: any,
  userId: string,
  orgId?: string | null
): Promise<void> {
  // For org context: use org quotas (checkQuota handles this)
  // For personal context: use user plan limits
  if (orgId) {
    // Org memory limits are checked in checkQuota(), not here.
    // This function is for legacy personal-scope limits.
    return;
  }

  const { planId } = await getUserEffectivePlan(db, userId);
  const limits = PLANS[planId].limits;
  if (limits.maxMemories === Infinity) return;

  // Count only personal memories (orgId IS NULL, not in any org vault)
  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(memories)
    .where(
      and(
        eq(memories.userId, userId),
        eq(memories.isActive, true),
        sql`${memories.orgId} IS NULL`,
        sql`(${memories.projectKey} IS NULL OR ${memories.projectKey} = '')`
      )
    )
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxMemories) {
    throw new PlanLimitError("Personal memories", current, limits.maxMemories, planId);
  }
}

export async function checkApiTokenLimit(
  db: any,
  userId: string
): Promise<void> {
  const { planId } = await getUserEffectivePlan(db, userId);
  const limits = PLANS[planId].limits;
  if (limits.maxApiTokens === Infinity) return;

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxApiTokens) {
    throw new PlanLimitError("API tokens", current, limits.maxApiTokens, planId);
  }
}

export async function checkOrgMemberLimit(
  db: any,
  orgId: string,
  performingUserId?: string
): Promise<void> {

  const quotaRows = await db
    .select({ plan: orgQuotas.plan })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, orgId))
    .limit(1)
    .all();

  const planId = resolvePlan(quotaRows[0]?.plan);
  const limits = PLANS[planId].limits;
  if (limits.maxOrgMembers === Infinity) return;

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(organizationMembers)
    .where(eq(organizationMembers.orgId, orgId))
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxOrgMembers) {
    throw new PlanLimitError("Organization members", current, limits.maxOrgMembers, planId);
  }
}

export async function checkTeamLimit(
  db: any,
  orgId: string,
  performingUserId?: string
): Promise<void> {

  const quotaRows = await db
    .select({ plan: orgQuotas.plan })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, orgId))
    .limit(1)
    .all();

  const planId = resolvePlan(quotaRows[0]?.plan);
  const limits = PLANS[planId].limits;
  if (limits.maxTeams === Infinity) return;

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(teams)
    .where(eq(teams.orgId, orgId))
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxTeams) {
    throw new PlanLimitError("Teams", current, limits.maxTeams, planId);
  }
}

export async function checkTeamMemberLimit(
  db: any,
  teamId: string,
  performingUserId?: string
): Promise<void> {

  const teamRows = await db
    .select({ orgId: teams.orgId })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1)
    .all();
  if (!teamRows.length) return;

  const quotaRows = await db
    .select({ plan: orgQuotas.plan })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, teamRows[0].orgId))
    .limit(1)
    .all();

  const planId = resolvePlan(quotaRows[0]?.plan);
  const limits = PLANS[planId].limits;
  if (limits.maxTeamMembers === Infinity) return;

  const countRows = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(teamMembers)
    .where(eq(teamMembers.teamId, teamId))
    .all();

  const current = Number(countRows[0]?.count ?? 0);
  if (current >= limits.maxTeamMembers) {
    throw new PlanLimitError("Team members", current, limits.maxTeamMembers, planId);
  }
}

export type UsageStats = {
  tokenId: string;
  tokenName: string;
  totalRecalls: number;
  totalCommits: number;
  totalTokens: number;
  dailyBreakdown: Array<{
    date: string;
    recalls: number;
    commits: number;
    tokens: number;
  }>;
};

export async function getUserUsageStats(
  db: any,
  userId: string
): Promise<UsageStats[]> {
  const tokenRows = await db
    .select({ id: apiTokens.id, name: apiTokens.name })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .all();

  const oauthRows = await db
    .select({ id: oauthAccessTokensV2.id, name: sql<string>`'OAuth Connection'` })
    .from(oauthAccessTokensV2)
    .where(eq(oauthAccessTokensV2.userId, userId))
    .all();

  const allTokens = [
    ...tokenRows,
    ...oauthRows.map((o: any) => ({ id: o.id, name: `OAuth Integration (${o.id.slice(0, 8)})` })),
    { id: userId, name: "Claude Integration" }
  ];

  if (allTokens.length === 0) return [];

  const tokenIds = allTokens.map((t: any) => t.id);

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const dateStr = thirtyDaysAgo.toISOString().slice(0, 10);

  const usageRows = await db
    .select()
    .from(tokenUsages)
    .where(
      and(
        sql`${tokenUsages.tokenId} IN (${sql.join(
          tokenIds.map((id: string) => sql`${id}`),
          sql`, `
        )})`,
        sql`${tokenUsages.date} >= ${dateStr}`
      )
    )
    .all();

  const byToken = new Map<string, any[]>();
  for (const row of usageRows) {
    const existing = byToken.get(row.tokenId) ?? [];
    existing.push(row);
    byToken.set(row.tokenId, existing);
  }

  return allTokens
    .map((token: any) => {
      const rows = byToken.get(token.id) ?? [];
      const totalRecalls = rows.reduce((acc: number, r: any) => acc + (r.recallCount ?? 0), 0);
      const totalCommits = rows.reduce((acc: number, r: any) => acc + (r.commitCount ?? 0), 0);
      const totalTokens = rows.reduce((acc: number, r: any) => acc + (r.tokensConsumed ?? 0), 0);
      const dailyBreakdown = rows
        .map((r: any) => ({ date: r.date, recalls: r.recallCount ?? 0, commits: r.commitCount ?? 0, tokens: r.tokensConsumed ?? 0 }))
        .sort((a: any, b: any) => a.date.localeCompare(b.date));
      return { tokenId: token.id, tokenName: token.name, totalRecalls, totalCommits, totalTokens, dailyBreakdown };
    })
    .filter((token: any) => token.totalRecalls > 0 || token.totalCommits > 0 || token.totalTokens > 0 || token.dailyBreakdown.length > 0);
}

export async function grantFeatureOverride(
  db: any,
  userId: string,
  planId: PlanId,
  grantedByUserId: string,
  reason?: string,
  expiresAt?: number
): Promise<void> {
  const id = crypto.randomUUID();
  const now = Date.now();

  await db
    .insert(featureOverrides)
    .values({
      id,
      userId,
      planId,
      reason: reason ?? null,
      grantedBy: grantedByUserId,
      grantedAt: now,
      expiresAt: expiresAt ?? null,
      createdAt: now,
    })
    .run();
}

export async function revokeFeatureOverride(
  db: any,
  userId: string
): Promise<void> {
  await db
    .delete(featureOverrides)
    .where(eq(featureOverrides.userId, userId))
    .run();
}
