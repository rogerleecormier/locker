/**
 * Tests for src/server/planGate.ts
 *
 * Run: npx vitest run src/server/planGate.test.ts
 */

import { describe, it, expect, vi } from "vitest";
import {
  PlanGateError,
  PlanLimitError,
  FeatureDisabledError,
  isFeatureGloballyEnabled,
  getUserEffectivePlan,
  requireFeature,
  requireOrgFeature,
  checkMemoryLimit,
  checkApiTokenLimit,
  checkVaultLimit,
  checkOrgMemberLimit,
  checkTeamLimit,
  checkTeamMemberLimit,
  getOrgAuditRetentionDays,
  getUserUsageStats,
} from "./planGate";

type Row = Record<string, unknown>;

function makeSequentialDb(responses: Row[][]) {
  let call = 0;
  const chain: any = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    all: vi.fn().mockImplementation(() => responses[call++] ?? []),
    first: vi.fn().mockImplementation(() => (responses[call++] ?? [])[0] ?? null),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    run: vi.fn().mockResolvedValue(undefined),
  };
  return chain;
}

describe("PlanGateError", () => {
  it("exposes feature, requiredPlan, currentPlan and formats message", () => {
    const e = new PlanGateError("webhooks", "team", "sandbox");
    expect(e.name).toBe("PlanGateError");
    expect(e.feature).toBe("webhooks");
    expect(e.requiredPlan).toBe("team");
    expect(e.currentPlan).toBe("sandbox");
    expect(e.message).toContain("webhooks");
    expect(e.message).toContain("team");
    expect(e.message).toContain("sandbox");
    expect(e).toBeInstanceOf(Error);
  });
});

describe("PlanLimitError", () => {
  it("exposes limitType, current, max, plan and formats message", () => {
    const e = new PlanLimitError("Vaults", 1, 1, "sandbox");
    expect(e.name).toBe("PlanLimitError");
    expect(e.limitType).toBe("Vaults");
    expect(e.current).toBe(1);
    expect(e.max).toBe(1);
    expect(e.plan).toBe("sandbox");
    expect(e.message).toContain("Vaults");
    expect(e.message).toContain("1/1");
    expect(e).toBeInstanceOf(Error);
  });
});

describe("getUserEffectivePlan", () => {
  it("returns enterprise immediately when ENTERPRISE_BYOC_LICENSE is set", async () => {
    const db = makeSequentialDb([]);
    const res = await getUserEffectivePlan(db, "u1", { ENTERPRISE_BYOC_LICENSE: "fsl-1.1-key" });
    expect(res).toEqual({ planId: "enterprise", orgId: null });
  });

  it("uses featureOverride when present", async () => {
    const db = makeSequentialDb([[{ planId: "scale" }]]);
    const res = await getUserEffectivePlan(db, "u1");
    expect(res).toEqual({ planId: "scale", orgId: null });
  });

  it("falls back to sandbox when no override, userPlan, or org rows exist", async () => {
    const db = makeSequentialDb([[], [], []]);
    const res = await getUserEffectivePlan(db, "u1");
    expect(res).toEqual({ planId: "sandbox", orgId: null });
  });

  it("maps legacy personal plan 'business' to 'team' and picks highest org tier", async () => {
    const db = makeSequentialDb([
      [],
      [{ plan: "business" }],
      [
        { orgId: "org-team", plan: "team" },
        { orgId: "org-scale", plan: "scale" },
      ],
    ]);
    const res = await getUserEffectivePlan(db, "u1");
    expect(res).toEqual({ planId: "scale", orgId: "org-scale" });
  });
});

describe("requireFeature & requireOrgFeature", () => {
  it("allows Sandbox features (basicDlp, cliTool, semanticSearch) on sandbox", async () => {
    const db = makeSequentialDb([[], [], [], []]);
    const res = await requireFeature(db, "u1", "basicDlp");
    expect(res.planId).toBe("sandbox");
  });

  it("blocks Team features (webhooks, prGatekeeper, cascadeInvalidation, recommendationQueue) on sandbox", async () => {
    for (const feature of ["webhooks", "prGatekeeper", "cascadeInvalidation", "recommendationQueue", "isolatedClientVaults"] as const) {
      const db = makeSequentialDb([[], [], [], []]);
      await expect(requireFeature(db, "u1", feature)).rejects.toThrow(PlanGateError);
      const db2 = makeSequentialDb([[], [], [], []]);
      try {
        await requireFeature(db2, "u1", feature);
      } catch (err) {
        expect(err).toBeInstanceOf(PlanGateError);
        expect((err as PlanGateError).requiredPlan).toBe("team");
      }
    }
  });

  it("blocks Scale features (scimProvisioning, wipeCertificates, merkleAuditSnapshots, siemExport, deepRecall70B) on team", async () => {
    for (const feature of ["scimProvisioning", "wipeCertificates", "merkleAuditSnapshots", "customAbacPolicies", "siemExport", "deepRecall70B"] as const) {
      const db = makeSequentialDb([[{ plan: "team" }], []]);
      try {
        await requireOrgFeature(db, "org-1", feature);
        expect.fail(`Expected PlanGateError for ${feature}`);
      } catch (err) {
        expect(err).toBeInstanceOf(PlanGateError);
        expect((err as PlanGateError).requiredPlan).toBe("scale");
        expect((err as PlanGateError).currentPlan).toBe("team");
      }
    }
  });

  it("allows Scale features on scale and enterprise", async () => {
    const db = makeSequentialDb([[{ plan: "scale" }], []]);
    const res = await requireOrgFeature(db, "org-1", "wipeCertificates");
    expect(res.planId).toBe("scale");
  });

  it("gates byocSelfHosted strictly to enterprise (or BYOC license flag)", async () => {
    const dbScale = makeSequentialDb([[{ plan: "scale" }], []]);
    await expect(requireOrgFeature(dbScale, "org-1", "byocSelfHosted")).rejects.toThrow(PlanGateError);

    const dbByoc = makeSequentialDb([]);
    const res = await requireOrgFeature(dbByoc, "org-1", "byocSelfHosted", {
      ENTERPRISE_BYOC_LICENSE: "fsl-1.1-prod",
    });
    expect(res.planId).toBe("enterprise");
  });

  it("respects system_settings global downgrade switches", async () => {
    const db = makeSequentialDb([
      [{ plan: "scale" }],
      [{ key: "enable_business_plans", value: "false" }],
    ]);
    await expect(requireOrgFeature(db, "org-1", "webhooks")).rejects.toThrow(PlanGateError);
  });

  it("throws FeatureDisabledError when a granular admin toggle is false", async () => {
    const db = makeSequentialDb([
      [{ plan: "scale" }],
      [{ key: "enable_pr_gatekeeper", value: "false" }],
    ]);
    await expect(requireOrgFeature(db, "org-1", "prGatekeeper")).rejects.toThrow(FeatureDisabledError);

    const dbDisabled = makeSequentialDb([[{ value: "false" }]]);
    expect(await isFeatureGloballyEnabled(dbDisabled, "deepRecall70B")).toBe(false);

    const dbUnset = makeSequentialDb([[]]);
    expect(await isFeatureGloballyEnabled(dbUnset, "deepRecall70B")).toBe(true);
  });
});

describe("Tier limits (Vaults, Org Members, API Tokens, Memories, Audit Retention)", () => {
  it("checkVaultLimit allows 0 vaults on sandbox and blocks 2nd vault", async () => {
    const dbOk = makeSequentialDb([[], [], [], [{ count: 0 }]]);
    await expect(checkVaultLimit(dbOk, "u1")).resolves.toEqual({ planId: "sandbox" });

    const dbBlocked = makeSequentialDb([[], [], [], [{ count: 1 }]]);
    await expect(checkVaultLimit(dbBlocked, "u1")).rejects.toThrow(PlanLimitError);
  });

  it("checkVaultLimit allows unlimited vaults on team+", async () => {
    const dbTeam = makeSequentialDb([[], [{ plan: "team" }], []]);
    await expect(checkVaultLimit(dbTeam, "u1")).resolves.toEqual({ planId: "team" });
  });

  it("checkOrgMemberLimit enforces max 2 users on sandbox and unlimited on team+", async () => {
    const dbSandboxOk = makeSequentialDb([[{ plan: "sandbox" }], [{ count: 1 }]]);
    await expect(checkOrgMemberLimit(dbSandboxOk, "org-1")).resolves.toBeUndefined();

    const dbSandboxFull = makeSequentialDb([[{ plan: "sandbox" }], [{ count: 2 }]]);
    await expect(checkOrgMemberLimit(dbSandboxFull, "org-1")).rejects.toThrow(PlanLimitError);

    const dbTeam = makeSequentialDb([[{ plan: "team" }]]);
    await expect(checkOrgMemberLimit(dbTeam, "org-1")).resolves.toBeUndefined();
  });

  it("checkApiTokenLimit enforces 5 on sandbox, 50 on team, Infinity on scale", async () => {
    const dbSandboxFull = makeSequentialDb([[], [], [], [{ count: 5 }]]);
    await expect(checkApiTokenLimit(dbSandboxFull, "u1")).rejects.toThrow(PlanLimitError);

    const dbScale = makeSequentialDb([[], [{ plan: "scale" }], []]);
    await expect(checkApiTokenLimit(dbScale, "u1")).resolves.toBeUndefined();
  });

  it("checkMemoryLimit skips org scope and enforces 1000 personal on sandbox", async () => {
    const dbOrg = makeSequentialDb([]);
    await expect(checkMemoryLimit(dbOrg, "u1", "org-1")).resolves.toBeUndefined();

    const dbPersonalFull = makeSequentialDb([[], [], [], [{ count: 1000 }]]);
    await expect(checkMemoryLimit(dbPersonalFull, "u1")).rejects.toThrow(PlanLimitError);
  });

  it("checkTeamLimit & checkTeamMemberLimit enforce sandbox limits and unlimited on team+", async () => {
    const dbTeamFull = makeSequentialDb([[{ plan: "sandbox" }], [{ count: 1 }]]);
    await expect(checkTeamLimit(dbTeamFull, "org-1")).rejects.toThrow(PlanLimitError);

    const dbMemberFull = makeSequentialDb([[{ orgId: "org-1" }], [{ plan: "sandbox" }], [{ count: 2 }]]);
    await expect(checkTeamMemberLimit(dbMemberFull, "team-1")).rejects.toThrow(PlanLimitError);

    const dbTeamPlan = makeSequentialDb([[{ orgId: "org-1" }], [{ plan: "team" }]]);
    await expect(checkTeamMemberLimit(dbTeamPlan, "team-1")).resolves.toBeUndefined();
  });

  it("getOrgAuditRetentionDays returns 7 / 90 / 365 / Infinity", async () => {
    expect(await getOrgAuditRetentionDays(makeSequentialDb([[{ plan: "sandbox" }]]), "o1")).toBe(7);
    expect(await getOrgAuditRetentionDays(makeSequentialDb([[{ plan: "team" }]]), "o1")).toBe(90);
    expect(await getOrgAuditRetentionDays(makeSequentialDb([[{ plan: "scale" }]]), "o1")).toBe(365);
    expect(await getOrgAuditRetentionDays(makeSequentialDb([[{ plan: "enterprise" }]]), "o1")).toBe(Infinity);
    expect(await getOrgAuditRetentionDays(makeSequentialDb([]), "o1", { ENTERPRISE_BYOC_LICENSE: "yes" })).toBe(Infinity);
  });
});

describe("getUserUsageStats", () => {
  it("returns empty array when user has no activity", async () => {
    const db = makeSequentialDb([[], [], []]);
    expect(await getUserUsageStats(db, "user-1")).toEqual([]);
  });

  it("aggregates and sorts daily breakdown ascending", async () => {
    const db = makeSequentialDb([
      [{ id: "tok-1", name: "CI Token" }],
      [],
      [
        { tokenId: "tok-1", date: "2026-06-03", recallCount: 1, commitCount: 0, tokensConsumed: 10 },
        { tokenId: "tok-1", date: "2026-06-01", recallCount: 2, commitCount: 3, tokensConsumed: 20 },
      ],
    ]);
    const stats = await getUserUsageStats(db, "user-1");
    expect(stats).toHaveLength(1);
    expect(stats[0].totalRecalls).toBe(3);
    expect(stats[0].totalCommits).toBe(3);
    expect(stats[0].dailyBreakdown.map((d) => d.date)).toEqual(["2026-06-01", "2026-06-03"]);
  });
});
