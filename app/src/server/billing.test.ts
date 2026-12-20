/**
 * Tests for src/server/billing.ts (Stripe billing, webhooks, and seat sync)
 *
 * Run: npx vitest run src/server/billing.test.ts
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  resolveStripePriceId,
  resolvePlanFromStripePriceId,
  handleStripeWebhook,
  updateSubscriptionSeats,
} from "./billing";
import type { CloudflareEnv } from "~/types/cloudflare";

// Mock crypto.getOrCreateVaultKey so provisionManagedOrg doesn't hit real D1
vi.mock("./crypto", () => ({
  getOrCreateVaultKey: vi.fn().mockResolvedValue(new Uint8Array(32)),
}));

// Mock drizzle-orm/d1 so handleStripeWebhook uses our controllable mock DB
const mockDbHolder: { current: any } = { current: null };
vi.mock("drizzle-orm/d1", () => ({
  drizzle: vi.fn(() => mockDbHolder.current),
}));

function makeTestEnv(overrides: Partial<CloudflareEnv> = {}): CloudflareEnv {
  return {
    DB: {} as any,
    SESSION_KV: {} as any,
    VECTOR_INDEX: {} as any,
    AI: {} as any,
    ASSETS: {} as any,
    ENCRYPTION_KEY: "test-enc-key",
    BETTER_AUTH_SECRET: "test-auth-secret",
    BETTER_AUTH_URL: "https://app.locker.dev",
    EXPORT_SIGNING_KEY: "test-export-key",
    ADMIN_USER_ID: "admin-1",
    CLAUDE_CLIENT_ID: "cid",
    CLAUDE_CLIENT_SECRET: "csec",
    ARCHIVE_QUEUE: {} as any,
    STRIPE_SECRET_KEY: "sk_test_123",
    STRIPE_WEBHOOK_SECRET: "whsec_test_123",
    STRIPE_PRICE_TEAM_MONTHLY: "price_team_mo",
    STRIPE_PRICE_TEAM_ANNUAL: "price_team_yr",
    STRIPE_PRICE_SCALE_MONTHLY: "price_scale_mo",
    STRIPE_PRICE_SCALE_ANNUAL: "price_scale_yr",
    ...overrides,
  };
}

function makeSequentialDb(selectResponses: any[][]) {
  let call = 0;
  const inserts: any[] = [];
  const updates: any[] = [];

  const db: any = {
    inserts,
    updates,
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    all: vi.fn().mockImplementation(async () => selectResponses[call++] ?? []),
    insert: vi.fn(() => ({
      values: vi.fn((vals: any) => {
        inserts.push(vals);
        const p: any = Promise.resolve(undefined);
        p.catch = () => p;
        return p;
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn((vals: any) => {
        updates.push(vals);
        return {
          where: vi.fn().mockResolvedValue(undefined),
        };
      }),
    })),
  };

  return db;
}

describe("Stripe price mapping", () => {
  const env = makeTestEnv();

  it("resolves monthly and annual price IDs for team and scale", () => {
    expect(resolveStripePriceId(env, "team", "monthly")).toBe("price_team_mo");
    expect(resolveStripePriceId(env, "team", "annual")).toBe("price_team_yr");
    expect(resolveStripePriceId(env, "scale", "monthly")).toBe("price_scale_mo");
    expect(resolveStripePriceId(env, "scale", "annual")).toBe("price_scale_yr");
  });

  it("throws when price ID is not configured", () => {
    const emptyEnv = makeTestEnv({ STRIPE_PRICE_SCALE_ANNUAL: undefined });
    expect(() => resolveStripePriceId(emptyEnv, "scale", "annual")).toThrow(
      /not configured/i,
    );
  });

  it("reverse-maps price IDs back to plan tiers", () => {
    expect(resolvePlanFromStripePriceId(env, "price_team_mo")).toBe("team");
    expect(resolvePlanFromStripePriceId(env, "price_team_yr")).toBe("team");
    expect(resolvePlanFromStripePriceId(env, "price_scale_mo")).toBe("scale");
    expect(resolvePlanFromStripePriceId(env, "price_scale_yr")).toBe("scale");
    expect(resolvePlanFromStripePriceId(env, "price_other")).toBeNull();
    expect(resolvePlanFromStripePriceId(env, null)).toBeNull();
  });
});

describe("handleStripeWebhook", () => {
  beforeEach(() => {
    mockDbHolder.current = null;
  });

  it("returns 500 when STRIPE_WEBHOOK_SECRET is missing", async () => {
    const env = makeTestEnv({ STRIPE_WEBHOOK_SECRET: undefined });
    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env);
    expect(res.status).toBe(500);
  });

  it("returns 400 when stripe-signature header is missing", async () => {
    const env = makeTestEnv();
    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env);
    expect(res.status).toBe(400);
  });

  it("returns 401 when signature verification fails", async () => {
    const env = makeTestEnv();
    const mockStripe: any = {
      webhooks: {
        constructEventAsync: vi.fn().mockRejectedValue(new Error("Bad signature")),
      },
    };
    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=bad" },
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env, mockStripe);
    expect(res.status).toBe(401);
  });

  it("skips duplicate events via billingEvents idempotency", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([[{ id: "evt_dup" }]]);
    mockDbHolder.current = db;

    const mockStripe: any = {
      webhooks: {
        constructEventAsync: vi.fn().mockResolvedValue({
          id: "evt_dup",
          type: "checkout.session.completed",
          data: { object: {} },
        }),
      },
    };

    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=valid" },
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env, mockStripe);
    expect(res.status).toBe(200);
    expect(db.inserts).toHaveLength(0);
  });

  it("provisions org, quota, vault, and userPlan on checkout.session.completed", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [], // billingEvents check
      [{ id: "user-1" }], // userExists
      [], // existingOrg
      [], // existingMember
      [], // existingQuota
      [], // existingVault
      [], // existing userPlans
    ]);
    mockDbHolder.current = db;

    const mockStripe: any = {
      webhooks: {
        constructEventAsync: vi.fn().mockResolvedValue({
          id: "evt_checkout_1",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_123",
              subscription: "sub_123",
              metadata: {
                userId: "user-1",
                orgId: "org-1",
                orgName: "Acme Agency",
                plan: "scale",
              },
            },
          },
        }),
      },
    };

    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=valid" },
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env, mockStripe);
    expect(res.status).toBe(200);

    // Org inserted with scale plan
    const orgInsert = db.inserts.find((v: any) => v.name === "Acme Agency");
    expect(orgInsert).toBeDefined();
    expect(orgInsert.plan).toBe("scale");
    expect(orgInsert.billingSubscriptionId).toBe("sub_123");

    // billingEvents recorded
    const evtInsert = db.inserts.find((v: any) => v.id === "evt_checkout_1");
    expect(evtInsert).toBeDefined();
  });

  it("updates org and user plan on customer.subscription.updated (annual scale price)", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [], // billingEvents check
      [{ id: "user-1" }], // userExists
      [{ userId: "user-1" }], // existing userPlan
      [{ id: "org-1" }], // orgExists
    ]);
    mockDbHolder.current = db;

    const mockStripe: any = {
      webhooks: {
        constructEventAsync: vi.fn().mockResolvedValue({
          id: "evt_sub_upd_1",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_123",
              customer: "cus_123",
              status: "active",
              metadata: { userId: "user-1", orgId: "org-1", plan: "team" },
              items: { data: [{ price: { id: "price_scale_yr" } }] },
            },
          },
        }),
      },
    };

    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=valid" },
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env, mockStripe);
    expect(res.status).toBe(200);

    // Price ID price_scale_yr overrides metadata.plan to "scale"
    expect(db.updates.some((u: any) => u.plan === "scale")).toBe(true);
  });

  it("downgrades org, orgQuotas, and userPlans to sandbox on customer.subscription.deleted", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [], // billingEvents check
      [{ id: "user-1" }], // userExists
      [{ id: "org-1" }], // orgExists
    ]);
    mockDbHolder.current = db;

    const mockStripe: any = {
      webhooks: {
        constructEventAsync: vi.fn().mockResolvedValue({
          id: "evt_sub_del_1",
          type: "customer.subscription.deleted",
          data: {
            object: {
              id: "sub_123",
              customer: "cus_123",
              status: "canceled",
              metadata: { userId: "user-1", orgId: "org-1" },
            },
          },
        }),
      },
    };

    const req = new Request("https://app.locker.dev/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=valid" },
      body: "{}",
    });
    const res = await handleStripeWebhook(req, env, mockStripe);
    expect(res.status).toBe(200);

    const sandboxUpdates = db.updates.filter((u: any) => u.plan === "sandbox");
    expect(sandboxUpdates.length).toBeGreaterThanOrEqual(3);
  });
});

describe("updateSubscriptionSeats", () => {
  it("updates Stripe subscription quantity when active member count changes", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [{ plan: "team", billingSubscriptionId: "sub_999" }],
      [{ count: 4 }],
    ]);
    const mockStripe: any = {
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: "sub_999",
          items: { data: [{ id: "si_1", quantity: 2 }] },
        }),
        update: vi.fn().mockResolvedValue({ id: "sub_999" }),
      },
    };

    await updateSubscriptionSeats(db, env, "org-1", mockStripe);
    expect(mockStripe.subscriptions.retrieve).toHaveBeenCalledWith("sub_999");
    expect(mockStripe.subscriptions.update).toHaveBeenCalledWith("sub_999", {
      items: [{ id: "si_1", quantity: 4 }],
      proration_behavior: "create_prorations",
    });
  });

  it("does not call Stripe update when seat count already matches", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [{ plan: "scale", billingSubscriptionId: "sub_999" }],
      [{ count: 3 }],
    ]);
    const mockStripe: any = {
      subscriptions: {
        retrieve: vi.fn().mockResolvedValue({
          id: "sub_999",
          items: { data: [{ id: "si_1", quantity: 3 }] },
        }),
        update: vi.fn(),
      },
    };

    await updateSubscriptionSeats(db, env, "org-1", mockStripe);
    expect(mockStripe.subscriptions.update).not.toHaveBeenCalled();
  });

  it("skips seat sync for sandbox or comp plans", async () => {
    const env = makeTestEnv();
    const db = makeSequentialDb([
      [{ plan: "sandbox", billingSubscriptionId: "sub_999" }],
    ]);
    const mockStripe: any = {
      subscriptions: { retrieve: vi.fn(), update: vi.fn() },
    };

    await updateSubscriptionSeats(db, env, "org-1", mockStripe);
    expect(mockStripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });
});
