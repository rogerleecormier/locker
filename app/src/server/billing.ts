/**
 * Stripe Billing Integration
 *
 * Locker uses Stripe for all SaaS billing operations:
 * - Per-seat Checkout Sessions (Team / Agency Core & Scale / Compliance, monthly & annual)
 * - Customer Billing Portal
 * - Webhook processing for org provisioning, plan updates, and cancellations
 * - Automatic organization seat quantity synchronization (including SCIM deprovisioning)
 */

import Stripe from "stripe";
import { createServerFn } from "@tanstack/react-start";
import { drizzle } from "drizzle-orm/d1";
import { eq, and, sql } from "drizzle-orm";
import { requireSession } from "./session";
import {
  userPlans,
  organizations,
  organizationMembers,
  orgQuotas,
  vaults,
  users,
  billingEvents,
} from "~/db/schema";
import { getOrCreateVaultKey } from "./crypto";
import {
  isStripeBilled,
  resolvePlan,
  type BillingInterval,
  type PlanId,
} from "~/lib/plans";
import type { CloudflareEnv } from "~/types/cloudflare";

type CFContext = { cloudflare: { env: CloudflareEnv; ctx: ExecutionContext } };

// ── Stripe Client & Price Mapping ─────────────────────────────────────────────

export function createStripeClient(env: CloudflareEnv): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error("Stripe billing is not configured (missing STRIPE_SECRET_KEY)");
  }
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });
}

export function resolveStripePriceId(
  env: CloudflareEnv,
  plan: "team" | "scale",
  interval: BillingInterval,
): string {
  const priceId =
    plan === "scale"
      ? interval === "annual"
        ? env.STRIPE_PRICE_SCALE_ANNUAL
        : env.STRIPE_PRICE_SCALE_MONTHLY
      : interval === "annual"
        ? env.STRIPE_PRICE_TEAM_ANNUAL
        : env.STRIPE_PRICE_TEAM_MONTHLY;

  if (!priceId) {
    throw new Error(`Stripe price ID not configured for ${plan} (${interval})`);
  }
  return priceId;
}

export function resolvePlanFromStripePriceId(
  env: CloudflareEnv,
  priceId: string | null | undefined,
): "team" | "scale" | null {
  if (!priceId) return null;
  if (priceId === env.STRIPE_PRICE_TEAM_MONTHLY || priceId === env.STRIPE_PRICE_TEAM_ANNUAL) {
    return "team";
  }
  if (priceId === env.STRIPE_PRICE_SCALE_MONTHLY || priceId === env.STRIPE_PRICE_SCALE_ANNUAL) {
    return "scale";
  }
  return null;
}

function normalizeBilledPlan(raw: string | null | undefined): "team" | "scale" {
  const resolved = resolvePlan(raw);
  return resolved === "scale" ? "scale" : "team";
}

function getBaseUrl(env: CloudflareEnv): string {
  return (env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}

// ── Stripe Checkout & Portal ──────────────────────────────────────────────────

/**
 * Initiates a Stripe Checkout Session for Team / Agency Core or Scale / Compliance.
 * Supports monthly and annual per-seat billing.
 */
export const createCheckoutSession = createServerFn({ method: "POST" })
  .inputValidator(
    (
      data: unknown,
    ): {
      orgId?: string;
      plan?: "team" | "scale" | "business";
      interval?: BillingInterval;
      orgName?: string;
    } => {
      const d = (data ?? {}) as {
        orgId?: string;
        plan?: string;
        interval?: string;
        orgName?: string;
      };
      const plan = d.plan === "scale" ? "scale" : "team";
      const interval: BillingInterval = d.interval === "annual" ? "annual" : "monthly";
      return { orgId: d.orgId, plan, interval, orgName: d.orgName };
    },
  )
  .handler(async ({ data, context }) => {
    const { env } = (context as unknown as CFContext).cloudflare;
    const user = await requireSession(env);
    const db = drizzle(env.DB, {
      schema: { organizations, organizationMembers, users, userPlans },
    });

    const stripe = createStripeClient(env);
    const plan = normalizeBilledPlan(data.plan);
    const interval: BillingInterval = data.interval ?? "monthly";
    const priceId = resolveStripePriceId(env, plan, interval);
    const baseUrl = getBaseUrl(env);

    let seatCount = 1;
    let orgName = data.orgName ?? "My Organization";
    let customerId: string | undefined;

    if (data.orgId) {
      const memberRow = await db
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.orgId, data.orgId),
            eq(organizationMembers.userId, user.id),
          ),
        )
        .limit(1)
        .all();

      if (memberRow.length === 0 || !["owner", "admin"].includes(memberRow[0].role)) {
        throw new Error("Forbidden: Only org owners/admins can upgrade");
      }

      const orgRow = await db
        .select({
          name: organizations.name,
          billingCustomerId: organizations.billingCustomerId,
        })
        .from(organizations)
        .where(eq(organizations.id, data.orgId))
        .limit(1)
        .all();

      const seatRow = await db
        .select({ count: sql<number>`COUNT(DISTINCT ${organizationMembers.userId})` })
        .from(organizationMembers)
        .where(eq(organizationMembers.orgId, data.orgId))
        .all();

      orgName = orgRow[0]?.name ?? orgName;
      customerId = orgRow[0]?.billingCustomerId ?? undefined;
      seatCount = Math.max(1, Number(seatRow[0]?.count ?? 1));
    } else {
      const userPlanRow = await db
        .select({ billingCustomerId: userPlans.billingCustomerId })
        .from(userPlans)
        .where(eq(userPlans.userId, user.id))
        .limit(1)
        .all();
      customerId = userPlanRow[0]?.billingCustomerId ?? undefined;
    }

    const metadata: Record<string, string> = {
      userId: user.id,
      plan,
      interval,
      orgName,
      ...(data.orgId ? { orgId: data.orgId } : {}),
    };

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: priceId, quantity: seatCount }],
      ...(customerId ? { customer: customerId } : { customer_email: user.email }),
      allow_promotion_codes: true,
      metadata,
      subscription_data: {
        metadata,
      },
      success_url: `${baseUrl}/billing?success=true&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/billing?cancelled=true`,
    });

    if (!session.url) {
      throw new Error("Stripe did not return a checkout URL");
    }

    return { url: session.url };
  });

/**
 * Creates a Stripe Customer Billing Portal session for managing seats,
 * switching monthly/annual intervals, invoices, and cancellations.
 */
export const createPortalSession = createServerFn({ method: "POST" })
  .inputValidator((data: unknown): { orgId?: string } => {
    const d = (data ?? {}) as { orgId?: string };
    return { orgId: d.orgId };
  })
  .handler(async ({ data, context }) => {
    const { env } = (context as unknown as CFContext).cloudflare;
    const user = await requireSession(env);
    const db = drizzle(env.DB, {
      schema: { organizations, organizationMembers, userPlans },
    });

    const stripe = createStripeClient(env);
    const baseUrl = getBaseUrl(env);
    let billingCustomerId: string | null = null;

    if (data.orgId) {
      const memberRow = await db
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.orgId, data.orgId),
            eq(organizationMembers.userId, user.id),
          ),
        )
        .limit(1)
        .all();

      if (memberRow.length === 0 || !["owner", "admin"].includes(memberRow[0].role)) {
        throw new Error("Forbidden: Only org owners/admins can manage billing");
      }

      const orgRow = await db
        .select({ billingCustomerId: organizations.billingCustomerId })
        .from(organizations)
        .where(eq(organizations.id, data.orgId))
        .limit(1)
        .all();
      billingCustomerId = orgRow[0]?.billingCustomerId ?? null;
    } else {
      const userPlanRow = await db
        .select({ billingCustomerId: userPlans.billingCustomerId })
        .from(userPlans)
        .where(eq(userPlans.userId, user.id))
        .limit(1)
        .all();
      billingCustomerId = userPlanRow[0]?.billingCustomerId ?? null;
    }

    if (!billingCustomerId) {
      throw new Error("No active Stripe customer found for this account");
    }

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: billingCustomerId,
      return_url: `${baseUrl}/billing`,
    });

    return { url: portalSession.url };
  });

// ── Stripe Webhook Handler ────────────────────────────────────────────────────

async function userExists(db: any, userId: string): Promise<boolean> {
  const row = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .all();
  return row.length > 0;
}

async function orgExists(db: any, orgId: string): Promise<boolean> {
  const row = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
    .all();
  return row.length > 0;
}

function extractId(val: string | { id: string } | null | undefined): string | undefined {
  if (!val) return undefined;
  return typeof val === "string" ? val : val.id;
}

export async function handleStripeWebhook(
  request: Request,
  env: CloudflareEnv,
  stripeOverride?: Stripe,
): Promise<Response> {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET not configured");
    return new Response("Stripe webhook secret not configured", { status: 500 });
  }

  const signatureHeader = request.headers.get("stripe-signature");
  if (!signatureHeader) {
    return new Response("Missing stripe-signature header", { status: 400 });
  }

  const bodyText = await request.text();
  const stripe = stripeOverride ?? createStripeClient(env);

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      bodyText,
      signatureHeader,
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (err: any) {
    console.error(`[stripe-webhook] Signature verification failed: ${err?.message ?? err}`);
    return new Response("Stripe webhook signature verification failed", { status: 401 });
  }

  const db = drizzle(env.DB, {
    schema: { organizations, orgQuotas, users, userPlans, billingEvents },
  });

  if (event.id) {
    const existing = await db
      .select({ id: billingEvents.id })
      .from(billingEvents)
      .where(eq(billingEvents.id, event.id))
      .limit(1)
      .all();
    if (existing.length > 0) {
      console.log(`[stripe-webhook] event already processed: ${event.id}`);
      return new Response("OK", { status: 200 });
    }
  }

  console.log(`[stripe-webhook] received event: ${event.type} id: ${event.id}`);

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const metadata = session.metadata ?? {};
        const userId = metadata.userId;
        const orgName = metadata.orgName ?? "My Organization";
        const existingOrgId = metadata.orgId;
        const plan = normalizeBilledPlan(metadata.plan);

        if (!userId) {
          console.error("[stripe-webhook] checkout.session.completed missing userId");
          return new Response("Missing userId", { status: 400 });
        }

        if (!(await userExists(db, userId))) {
          console.error(`[stripe-webhook] userId does not exist: ${userId}`);
          return new Response("Invalid userId", { status: 400 });
        }

        const orgId = existingOrgId || crypto.randomUUID();
        const billingCustomerId = extractId(session.customer);
        const billingSubscriptionId = extractId(session.subscription);

        await provisionManagedOrg(env, {
          orgId,
          orgName,
          ownerUserId: userId,
          plan,
          billingCustomerId,
          billingSubscriptionId,
        });

        await upsertUserPlan(db, userId, plan, billingCustomerId, billingSubscriptionId);
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const sub = event.data.object as Stripe.Subscription;
        const metadata = sub.metadata ?? {};
        const userId = metadata.userId;
        const orgId = metadata.orgId;
        const priceId = sub.items?.data?.[0]?.price?.id;
        const mappedFromPrice = resolvePlanFromStripePriceId(env, priceId);
        const targetPlan = mappedFromPrice ?? normalizeBilledPlan(metadata.plan);
        const isActive = sub.status === "active" || sub.status === "trialing";
        const effectivePlan: PlanId = isActive ? targetPlan : "sandbox";
        const customerId = extractId(sub.customer);

        if (userId && (await userExists(db, userId))) {
          await upsertUserPlan(db, userId, effectivePlan, customerId, sub.id);
        }

        if (orgId && (await orgExists(db, orgId))) {
          await db
            .update(organizations)
            .set({
              plan: effectivePlan,
              billingCustomerId: customerId ?? undefined,
              billingSubscriptionId: sub.id,
              planActivatedAt: isActive ? Date.now() : null,
            })
            .where(eq(organizations.id, orgId));

          await db
            .update(orgQuotas)
            .set({
              plan: effectivePlan,
              ...getQuotaValuesForPlan(effectivePlan),
            })
            .where(eq(orgQuotas.orgId, orgId));
        }
        break;
      }

      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        const metadata = sub.metadata ?? {};
        const userId = metadata.userId;
        const orgId = metadata.orgId;
        const now = Date.now();

        if (userId && (await userExists(db, userId))) {
          await db
            .update(userPlans)
            .set({
              plan: "sandbox",
              billingSubscriptionId: null,
              planExpiresAt: now,
              updatedAt: new Date(),
            })
            .where(eq(userPlans.userId, userId));
        }

        if (orgId && (await orgExists(db, orgId))) {
          await db
            .update(organizations)
            .set({
              plan: "sandbox",
              billingSubscriptionId: null,
              planExpiresAt: now,
            })
            .where(eq(organizations.id, orgId));

          await db
            .update(orgQuotas)
            .set({
              plan: "sandbox",
              ...getQuotaValuesForPlan("sandbox"),
            })
            .where(eq(orgQuotas.orgId, orgId));
        }
        break;
      }
    }
  } catch (err: any) {
    console.error(`[stripe-webhook] processing error: ${err?.message ?? err}`);
    return new Response(`Webhook error: ${err?.message ?? "unknown"}`, { status: 500 });
  }

  if (event.id) {
    await db
      .insert(billingEvents)
      .values({ id: event.id, type: event.type, processedAt: Date.now() })
      .catch((e) => console.error(`[stripe-webhook] failed to record: ${e.message}`));
  }

  return new Response("OK", { status: 200 });
}

// ── Org Provisioning ──────────────────────────────────────────────────────────

export type TenantData = {
  orgId: string;
  orgName: string;
  ownerUserId: string;
  plan?: PlanId;
  billingCustomerId?: string;
  billingSubscriptionId?: string;
};

function getQuotaValuesForPlan(plan: PlanId): {
  monthlyMemories: number;
  monthlyRecalls: number;
  monthlyCommits: number;
} {
  switch (plan) {
    case "enterprise":
      return { monthlyMemories: 1000000, monthlyRecalls: 10000000, monthlyCommits: 1000000 };
    case "scale":
      return { monthlyMemories: 500000, monthlyRecalls: 5000000, monthlyCommits: 500000 };
    case "team":
    case "team_comp":
      return { monthlyMemories: 100000, monthlyRecalls: 1000000, monthlyCommits: 100000 };
    case "sandbox":
    default:
      return { monthlyMemories: 1000, monthlyRecalls: 10000, monthlyCommits: 2000 };
  }
}

export async function provisionManagedOrg(
  env: any,
  tenant: TenantData,
): Promise<{ orgId: string; vaultId: string }> {
  const db = drizzle(env.DB, {
    schema: { organizations, organizationMembers, orgQuotas, vaults },
  });

  const plan = resolvePlan(tenant.plan ?? "team");
  const now = Date.now();
  const vaultId = `org:${tenant.orgId}`;

  const existingOrg = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, tenant.orgId))
    .limit(1)
    .all();

  if (existingOrg.length === 0) {
    await db.insert(organizations).values({
      id: tenant.orgId,
      name: tenant.orgName,
      plan,
      billingCustomerId: tenant.billingCustomerId ?? null,
      billingSubscriptionId: tenant.billingSubscriptionId ?? null,
      planActivatedAt: now,
      createdAt: now,
    });
  } else {
    await db
      .update(organizations)
      .set({
        plan,
        billingCustomerId: tenant.billingCustomerId ?? undefined,
        billingSubscriptionId: tenant.billingSubscriptionId ?? undefined,
        planActivatedAt: now,
      })
      .where(eq(organizations.id, tenant.orgId));
  }

  const existingMember = await db
    .select({ userId: organizationMembers.userId })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.orgId, tenant.orgId),
        eq(organizationMembers.userId, tenant.ownerUserId),
      ),
    )
    .limit(1)
    .all();

  if (existingMember.length === 0) {
    await db.insert(organizationMembers).values({
      orgId: tenant.orgId,
      userId: tenant.ownerUserId,
      role: "owner",
      joinedAt: now,
    });
  }

  const quotaValues = getQuotaValuesForPlan(plan);

  const existingQuota = await db
    .select({ orgId: orgQuotas.orgId })
    .from(orgQuotas)
    .where(eq(orgQuotas.orgId, tenant.orgId))
    .limit(1)
    .all();

  if (existingQuota.length === 0) {
    await db.insert(orgQuotas).values({ orgId: tenant.orgId, plan, ...quotaValues });
  } else {
    await db.update(orgQuotas).set({ plan, ...quotaValues }).where(eq(orgQuotas.orgId, tenant.orgId));
  }

  await getOrCreateVaultKey(env.DB, env.ENCRYPTION_KEY, vaultId);

  const masterKekRef = `kek:${vaultId}`;
  const existingVault = await db
    .select({ id: vaults.id })
    .from(vaults)
    .where(eq(vaults.orgId, tenant.orgId))
    .limit(1)
    .all();

  if (existingVault.length === 0) {
    const { randomUUID } = await import("node:crypto");
    await db.insert(vaults).values({
      id: randomUUID(),
      orgId: tenant.orgId,
      vaultId,
      masterKekRef,
      provisionedAt: now,
      status: "active",
    });
  }

  console.log(`[provision] Org ${tenant.orgId} (${plan}) provisioned. vault=${vaultId}`);
  return { orgId: tenant.orgId, vaultId };
}

// ── Subscription Seat Sync (Stripe) ───────────────────────────────────────────

/**
 * Syncs the active distinct member count of an organization with its Stripe
 * subscription item quantity. Called on member invite/accept, member removal,
 * and SCIM deprovisioning/re-activation.
 */
export async function updateSubscriptionSeats(
  db: any,
  env: CloudflareEnv,
  orgId: string,
  stripeOverride?: Stripe,
): Promise<void> {
  const orgRows = await db
    .select({
      plan: organizations.plan,
      billingSubscriptionId: organizations.billingSubscriptionId,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
    .all();

  if (!orgRows.length) return;

  const org = orgRows[0];
  const resolvedPlan = resolvePlan(org.plan);
  if (!isStripeBilled(resolvedPlan) || !org.billingSubscriptionId) {
    return;
  }

  if (!stripeOverride && !env.STRIPE_SECRET_KEY) {
    console.warn(`[stripe-seat-sync] STRIPE_SECRET_KEY missing; skipping seat sync for org ${orgId}`);
    return;
  }

  const countRows = await db
    .select({ count: sql<number>`COUNT(DISTINCT ${organizationMembers.userId})` })
    .from(organizationMembers)
    .where(eq(organizationMembers.orgId, orgId))
    .all();

  const seatCount = Math.max(1, Number(countRows[0]?.count ?? 1));
  const stripe = stripeOverride ?? createStripeClient(env);

  try {
    const sub = await stripe.subscriptions.retrieve(org.billingSubscriptionId);
    const primaryItem = sub.items?.data?.[0];
    if (!primaryItem) return;

    if (primaryItem.quantity !== seatCount) {
      await stripe.subscriptions.update(org.billingSubscriptionId, {
        items: [{ id: primaryItem.id, quantity: seatCount }],
        proration_behavior: "create_prorations",
      });
      console.log(
        `[stripe-seat-sync] Synced org ${orgId} subscription ${org.billingSubscriptionId} to ${seatCount} seat(s)`,
      );
    }
  } catch (err: any) {
    console.error(`[stripe-seat-sync] Failed to sync seats for org ${orgId}: ${err?.message ?? err}`);
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function upsertUserPlan(
  db: ReturnType<typeof drizzle>,
  userId: string,
  plan: PlanId,
  billingCustomerId?: string,
  billingSubscriptionId?: string,
): Promise<void> {
  const existing = await db
    .select({ userId: userPlans.userId })
    .from(userPlans)
    .where(eq(userPlans.userId, userId))
    .limit(1)
    .all();

  if (existing.length > 0) {
    await db
      .update(userPlans)
      .set({
        plan,
        billingCustomerId: billingCustomerId ?? undefined,
        billingSubscriptionId: billingSubscriptionId ?? undefined,
        planActivatedAt: Date.now(),
        updatedAt: new Date(),
      })
      .where(eq(userPlans.userId, userId));
  } else {
    await db.insert(userPlans).values({
      userId,
      plan,
      billingCustomerId: billingCustomerId ?? null,
      billingSubscriptionId: billingSubscriptionId ?? null,
      planActivatedAt: Date.now(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
}
