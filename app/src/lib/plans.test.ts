/**
 * Tests for src/lib/plans.ts
 *
 * Coverage:
 *   1. PLANS shape — every plan has required keys, per-seat pricing, and limits
 *   2. resolvePlan — canonical and legacy strings map correctly, unknowns fall back to "sandbox"
 *   3. planAtLeast — ordering correctness across all plan pairs
 *   4. planHasFeature — tier boundaries for Sandbox, Team / Agency Core, Scale / Compliance, Enterprise BYOC
 *   5. getPlanLimits / getAuditRetentionDays / getPlanSeatPrice
 *   6. isTeamOrAbove / isScaleOrAbove / isStripeBilled / isEnterpriseByocLicensed
 *   7. PLAN_ORDER / SELF_SERVE_PLAN_ORDER
 *
 * Run: npx vitest run src/lib/plans.test.ts
 */

import { describe, it, expect } from "vitest";
import {
  PLANS,
  PLAN_ORDER,
  SELF_SERVE_PLAN_ORDER,
  resolvePlan,
  planAtLeast,
  planHasFeature,
  getPlanLimits,
  getAuditRetentionDays,
  getPlanSeatPrice,
  getRequiredPlanForFeature,
  isTeamOrAbove,
  isBusinessOrAbove,
  isScaleOrAbove,
  isStripeBilled,
  isEnterpriseByocLicensed,
  type PlanId,
} from "./plans";

describe("PLANS", () => {
  const planIds: PlanId[] = ["sandbox", "team", "team_comp", "scale", "enterprise"];

  it("defines all five plan ids", () => {
    for (const id of planIds) {
      expect(PLANS[id]).toBeDefined();
      expect(PLANS[id].id).toBe(id);
      expect(PLANS[id].label.length).toBeGreaterThan(0);
      expect(PLANS[id].price.length).toBeGreaterThan(0);
    }
  });

  it("has expected monthly and annual per-seat prices", () => {
    expect(getPlanSeatPrice("sandbox", "monthly")).toBe(0);
    expect(getPlanSeatPrice("sandbox", "annual")).toBe(0);
    expect(getPlanSeatPrice("team", "monthly")).toBe(29);
    expect(getPlanSeatPrice("team", "annual")).toBe(24);
    expect(getPlanSeatPrice("scale", "monthly")).toBe(59);
    expect(getPlanSeatPrice("scale", "annual")).toBe(49);
    expect(getPlanSeatPrice("enterprise", "monthly")).toBeNull();
    expect(getPlanSeatPrice("enterprise", "annual")).toBeNull();
  });

  it("enforces Sandbox limits (1 vault, max 2 users, 7-day audit retention)", () => {
    expect(PLANS.sandbox.limits.maxVaults).toBe(1);
    expect(PLANS.sandbox.limits.maxOrgMembers).toBe(2);
    expect(PLANS.sandbox.limits.auditRetentionDays).toBe(7);
    expect(PLANS.sandbox.features.semanticSearch).toBe(true);
    expect(PLANS.sandbox.features.cliTool).toBe(true);
    expect(PLANS.sandbox.features.basicDlp).toBe(true);
    expect(PLANS.sandbox.features.isolatedClientVaults).toBe(false);
    expect(PLANS.sandbox.features.webhooks).toBe(false);
    expect(PLANS.sandbox.features.prGatekeeper).toBe(false);
  });

  it("enforces Team / Agency Core packaging (unlimited vaults/seats, 90-day audit retention)", () => {
    expect(PLANS.team.limits.maxVaults).toBe(Infinity);
    expect(PLANS.team.limits.maxOrgMembers).toBe(Infinity);
    expect(PLANS.team.limits.auditRetentionDays).toBe(90);
    expect(PLANS.team.features.isolatedClientVaults).toBe(true);
    expect(PLANS.team.features.cascadeInvalidation).toBe(true);
    expect(PLANS.team.features.recommendationQueue).toBe(true);
    expect(PLANS.team.features.webhooks).toBe(true);
    expect(PLANS.team.features.prGatekeeper).toBe(true);
    expect(PLANS.team.features.enterpriseSSO).toBe(false);
    expect(PLANS.team.features.scimProvisioning).toBe(false);
    expect(PLANS.team.features.deepRecall70B).toBe(false);
  });

  it("team and team_comp have identical limits and features", () => {
    expect(PLANS.team.limits).toEqual(PLANS.team_comp.limits);
    expect(PLANS.team.features).toEqual(PLANS.team_comp.features);
  });

  it("enforces Scale / Compliance packaging (SSO, SCIM, Merkle, Wipe Certs, ABAC, SIEM, 70B)", () => {
    expect(PLANS.scale.limits.auditRetentionDays).toBe(365);
    expect(PLANS.scale.features.enterpriseSSO).toBe(true);
    expect(PLANS.scale.features.scimProvisioning).toBe(true);
    expect(PLANS.scale.features.merkleAuditSnapshots).toBe(true);
    expect(PLANS.scale.features.wipeCertificates).toBe(true);
    expect(PLANS.scale.features.vaultOffboarding).toBe(true);
    expect(PLANS.scale.features.customAbacPolicies).toBe(true);
    expect(PLANS.scale.features.siemExport).toBe(true);
    expect(PLANS.scale.features.deepRecall70B).toBe(true);
    expect(PLANS.scale.features.priorityAI).toBe(true);
    expect(PLANS.scale.features.byocSelfHosted).toBe(false);
  });

  it("enterprise plan has all limits as Infinity and all features enabled", () => {
    for (const val of Object.values(PLANS.enterprise.limits)) {
      expect(val).toBe(Infinity);
    }
    for (const val of Object.values(PLANS.enterprise.features)) {
      expect(val).toBe(true);
    }
  });
});

describe("resolvePlan", () => {
  it("maps canonical and legacy plan strings", () => {
    expect(resolvePlan("sandbox")).toBe("sandbox");
    expect(resolvePlan("free")).toBe("sandbox");
    expect(resolvePlan("team")).toBe("team");
    expect(resolvePlan("business")).toBe("team");
    expect(resolvePlan("agency")).toBe("team");
    expect(resolvePlan("team_comp")).toBe("team_comp");
    expect(resolvePlan("business_comp")).toBe("team_comp");
    expect(resolvePlan("scale")).toBe("scale");
    expect(resolvePlan("enterprise")).toBe("enterprise");
    expect(resolvePlan("byoc")).toBe("enterprise");
    expect(resolvePlan(null)).toBe("sandbox");
    expect(resolvePlan(undefined)).toBe("sandbox");
    expect(resolvePlan("unknown")).toBe("sandbox");
  });
});

describe("planAtLeast & helpers", () => {
  it("orders plans monotonically", () => {
    for (let i = 0; i < PLAN_ORDER.length; i++) {
      for (let j = 0; j < PLAN_ORDER.length; j++) {
        expect(planAtLeast(PLAN_ORDER[i], PLAN_ORDER[j])).toBe(i >= j);
      }
    }
  });

  it("returns required plan for gated features", () => {
    expect(getRequiredPlanForFeature("basicDlp")).toBe("sandbox");
    expect(getRequiredPlanForFeature("webhooks")).toBe("team");
    expect(getRequiredPlanForFeature("prGatekeeper")).toBe("team");
    expect(getRequiredPlanForFeature("scimProvisioning")).toBe("scale");
    expect(getRequiredPlanForFeature("wipeCertificates")).toBe("scale");
    expect(getRequiredPlanForFeature("deepRecall70B")).toBe("scale");
    expect(getRequiredPlanForFeature("byocSelfHosted")).toBe("enterprise");
  });

  it("checks isTeamOrAbove, isScaleOrAbove, and isStripeBilled", () => {
    expect(isTeamOrAbove("sandbox")).toBe(false);
    expect(isTeamOrAbove("team")).toBe(true);
    expect(isBusinessOrAbove("team_comp")).toBe(true);
    expect(isScaleOrAbove("team")).toBe(false);
    expect(isScaleOrAbove("scale")).toBe(true);
    expect(isScaleOrAbove("enterprise")).toBe(true);

    expect(isStripeBilled("sandbox")).toBe(false);
    expect(isStripeBilled("team")).toBe(true);
    expect(isStripeBilled("team_comp")).toBe(false);
    expect(isStripeBilled("scale")).toBe(true);
    expect(isStripeBilled("enterprise")).toBe(false);
  });

  it("checks getPlanLimits and getAuditRetentionDays", () => {
    expect(getPlanLimits("sandbox").maxVaults).toBe(1);
    expect(getAuditRetentionDays("sandbox")).toBe(7);
    expect(getAuditRetentionDays("team")).toBe(90);
    expect(getAuditRetentionDays("scale")).toBe(365);
    expect(getAuditRetentionDays("enterprise")).toBe(Infinity);
  });

  it("checks isEnterpriseByocLicensed", () => {
    expect(isEnterpriseByocLicensed(undefined)).toBe(false);
    expect(isEnterpriseByocLicensed({ ENTERPRISE_BYOC_LICENSE: "" })).toBe(false);
    expect(isEnterpriseByocLicensed({ ENTERPRISE_BYOC_LICENSE: "false" })).toBe(false);
    expect(isEnterpriseByocLicensed({ ENTERPRISE_BYOC_LICENSE: "0" })).toBe(false);
    expect(isEnterpriseByocLicensed({ ENTERPRISE_BYOC_LICENSE: "fsl-1.1-ent-key" })).toBe(true);
  });

  it("SELF_SERVE_PLAN_ORDER excludes team_comp", () => {
    expect(SELF_SERVE_PLAN_ORDER).toEqual(["sandbox", "team", "scale", "enterprise"]);
    expect(planHasFeature("team", "webhooks")).toBe(true);
  });
});
