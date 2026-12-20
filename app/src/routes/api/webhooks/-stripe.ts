/**
 * POST /api/webhooks/stripe
 *
 * Stripe billing webhook endpoint for Locker SaaS.
 * Validates the `stripe-signature` header via Stripe Web Crypto verification,
 * dispatches to the appropriate billing handler, and triggers org provisioning
 * on checkout completion.
 *
 * Relevant Stripe event types handled:
 *   - checkout.session.completed       → completed checkout, provision org & plan
 *   - customer.subscription.created    → subscription created, sync plan
 *   - customer.subscription.updated    → plan/interval/status changes mid-cycle
 *   - customer.subscription.deleted    → downgrade to sandbox
 *
 * Idempotency: each event.id is recorded in `billing_events` to prevent
 * double-processing on replay.
 *
 * Env vars required:
 *   STRIPE_SECRET_KEY      — Stripe secret API key
 *   STRIPE_WEBHOOK_SECRET  — Stripe webhook signing secret (whsec_...)
 */

import type { CloudflareEnv } from "~/types/cloudflare";
import { handleStripeWebhook } from "~/server/billing";

export default {
  POST: async (request: Request, { env }: { env: CloudflareEnv }) => {
    return handleStripeWebhook(request, env);
  },
};
