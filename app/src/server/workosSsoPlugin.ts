import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "~/db/schema";
import {
  accounts,
  organizationMembers,
  ssoDirectoryLinks,
  ssoDomains,
  users,
  verifications,
} from "~/db/controlSchema";
import { updateSubscriptionSeats } from "~/server/billing";
import {
  authenticateWorkosCode,
  buildWorkosAuthorizationUrl,
  extractEmailDomain,
  resolveWorkosOrgByEmail,
  type WorkosSsoProfile,
} from "~/server/workos";
import type { CloudflareEnv } from "~/types/cloudflare";

const STATE_KV_PREFIX = "workos_sso_state:";
const STATE_TTL_SECONDS = 300;

interface SsoStatePayload {
  orgId: string;
  workosOrganizationId: string;
  callbackURL: string;
}

function sanitizeCallbackUrl(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

/**
 * Links a verified WorkOS SSO profile (`idp_id` / `email`) to a Better Auth user
 * and organization membership, reactivating any prior inactive directory link.
 */
export async function linkWorkosProfileToUserAndOrg(
  db: ReturnType<typeof drizzle<typeof schema>>,
  input: { orgId: string; profile: WorkosSsoProfile; env?: CloudflareEnv },
): Promise<{ user: typeof users.$inferSelect; isNewUser: boolean }> {
  const now = Date.now();
  const nowDate = new Date(now);
  const email = input.profile.email.trim().toLowerCase();
  const idpSubject = input.profile.idp_id || input.profile.id;
  const displayName =
    [input.profile.first_name, input.profile.last_name].filter(Boolean).join(" ").trim() ||
    email.split("@")[0];

  // 1. Check existing account link by WorkOS IdP subject
  const existingAccount = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.providerId, "workos"), eq(accounts.accountId, idpSubject)))
    .limit(1)
    .get();

  let user: typeof users.$inferSelect | undefined;
  let isNewUser = false;

  if (existingAccount) {
    user = await db.select().from(users).where(eq(users.id, existingAccount.userId)).limit(1).get();
  }

  // 2. Fallback to email lookup or create new user
  if (!user) {
    user = await db.select().from(users).where(eq(users.email, email)).limit(1).get();
    if (!user) {
      isNewUser = true;
      const newUserId = crypto.randomUUID();
      await db.insert(users).values({
        id: newUserId,
        name: displayName,
        email,
        emailVerified: true,
        createdAt: nowDate,
        updatedAt: nowDate,
      });
      user = await db.select().from(users).where(eq(users.id, newUserId)).limit(1).get();
    } else if (!user.emailVerified) {
      await db
        .update(users)
        .set({ emailVerified: true, updatedAt: nowDate })
        .where(eq(users.id, user.id));
    }

    if (!user) {
      throw new Error("Failed to provision user during WorkOS SSO callback");
    }

    if (!existingAccount) {
      await db.insert(accounts).values({
        id: crypto.randomUUID(),
        accountId: idpSubject,
        providerId: "workos",
        userId: user.id,
        createdAt: nowDate,
        updatedAt: nowDate,
      });
    }
  }

  // 3. Upsert / reactivate directory link keyed by (orgId, idpId)
  const existingLink = await db
    .select()
    .from(ssoDirectoryLinks)
    .where(and(eq(ssoDirectoryLinks.orgId, input.orgId), eq(ssoDirectoryLinks.idpId, idpSubject)))
    .limit(1)
    .get();

  if (existingLink) {
    await db
      .update(ssoDirectoryLinks)
      .set({
        userId: user.id,
        email,
        status: "active",
        deprovisionedAt: null,
        deprovisionReason: null,
        updatedAt: now,
      })
      .where(eq(ssoDirectoryLinks.id, existingLink.id));
  } else {
    await db.insert(ssoDirectoryLinks).values({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      userId: user.id,
      idpId: idpSubject,
      workosDirectoryUserId: null,
      email,
      status: "active",
      deprovisionedAt: null,
      deprovisionReason: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  // 4. Ensure active organization membership (preserve existing owner/admin role)
  const existingMember = await db
    .select()
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, input.orgId), eq(organizationMembers.userId, user.id)))
    .limit(1)
    .get();

  if (!existingMember) {
    await db.insert(organizationMembers).values({
      orgId: input.orgId,
      userId: user.id,
      role: "member",
      joinedAt: now,
    });
    if (input.env) {
      await updateSubscriptionSeats(db, input.env, input.orgId);
    }
  }

  return { user, isNewUser };
}

async function storeState(
  env: CloudflareEnv,
  db: ReturnType<typeof drizzle<typeof schema>>,
  state: string,
  payload: SsoStatePayload,
): Promise<void> {
  const serialized = JSON.stringify(payload);
  if (env.SESSION_KV) {
    await env.SESSION_KV.put(`${STATE_KV_PREFIX}${state}`, serialized, {
      expirationTtl: STATE_TTL_SECONDS,
    });
    return;
  }
  const now = Date.now();
  await db.insert(verifications).values({
    id: crypto.randomUUID(),
    identifier: `${STATE_KV_PREFIX}${state}`,
    value: serialized,
    expiresAt: new Date(now + STATE_TTL_SECONDS * 1000),
    createdAt: new Date(now),
    updatedAt: new Date(now),
  });
}

async function consumeState(
  env: CloudflareEnv,
  db: ReturnType<typeof drizzle<typeof schema>>,
  state: string,
): Promise<SsoStatePayload | null> {
  if (env.SESSION_KV) {
    const key = `${STATE_KV_PREFIX}${state}`;
    const raw = await env.SESSION_KV.get(key);
    if (!raw) return null;
    await env.SESSION_KV.delete(key);
    return JSON.parse(raw) as SsoStatePayload;
  }
  const identifier = `${STATE_KV_PREFIX}${state}`;
  const row = await db
    .select()
    .from(verifications)
    .where(eq(verifications.identifier, identifier))
    .limit(1)
    .get();
  if (!row) return null;
  await db.delete(verifications).where(eq(verifications.id, row.id));
  if (row.expiresAt.getTime() < Date.now()) return null;
  return JSON.parse(row.value) as SsoStatePayload;
}

export function workosSsoPlugin(env: CloudflareEnv): BetterAuthPlugin {
  return {
    id: "workos-sso",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/sign-in/email",
          handler: async (ctx) => {
            const body = ctx.body as { email?: string } | undefined;
            if (!body?.email) return;
            const db = drizzle(env.DB, { schema });
            const resolved = await resolveWorkosOrgByEmail(db, body.email);
            if (resolved?.enforced) {
              throw new APIError("FORBIDDEN", {
                message: `Enterprise SSO is enforced for ${resolved.orgName}. Please sign in with SSO.`,
              });
            }
          },
        },
      ],
    },
    endpoints: {
      workosDiscover: createAuthEndpoint(
        "/workos/discover",
        { method: "GET" },
        async (ctx) => {
          const reqUrl = ctx.request ? new URL(ctx.request.url) : null;
          const email =
            (ctx.query as Record<string, string> | undefined)?.email ??
            reqUrl?.searchParams.get("email") ??
            "";
          if (!email) {
            return ctx.json({ ssoAvailable: false, enforced: false });
          }
          const db = drizzle(env.DB, { schema });
          const resolved = await resolveWorkosOrgByEmail(db, email);
          if (!resolved) {
            return ctx.json({ ssoAvailable: false, enforced: false });
          }
          return ctx.json({
            ssoAvailable: true,
            enforced: resolved.enforced,
            orgId: resolved.orgId,
            orgName: resolved.orgName,
          });
        },
      ),

      workosAuthorize: createAuthEndpoint(
        "/workos/authorize",
        { method: "GET" },
        async (ctx) => {
          const reqUrl = ctx.request ? new URL(ctx.request.url) : null;
          const query = (ctx.query as Record<string, string> | undefined) ?? {};
          const email = query.email ?? reqUrl?.searchParams.get("email") ?? "";
          const callbackURL = sanitizeCallbackUrl(
            query.callbackURL ?? reqUrl?.searchParams.get("callbackURL"),
          );

          const db = drizzle(env.DB, { schema });
          const resolved = await resolveWorkosOrgByEmail(db, email);
          if (!resolved) {
            throw new APIError("NOT_FOUND", {
              message: "No active WorkOS Enterprise SSO configuration found for this email domain.",
            });
          }

          const state = crypto.randomUUID();
          await storeState(env, db, state, {
            orgId: resolved.orgId,
            workosOrganizationId: resolved.workosOrganizationId,
            callbackURL,
          });

          const redirectUri = `${env.BETTER_AUTH_URL}/api/auth/workos/callback`;
          const authorizeUrl = buildWorkosAuthorizationUrl(env, {
            organizationId: resolved.workosOrganizationId,
            connectionId: resolved.workosConnectionId,
            redirectUri,
            state,
            loginHint: email,
          });

          return ctx.redirect(authorizeUrl);
        },
      ),

      workosCallback: createAuthEndpoint(
        "/workos/callback",
        { method: "GET" },
        async (ctx) => {
          const reqUrl = ctx.request ? new URL(ctx.request.url) : null;
          const query = (ctx.query as Record<string, string> | undefined) ?? {};
          const code = query.code ?? reqUrl?.searchParams.get("code") ?? "";
          const state = query.state ?? reqUrl?.searchParams.get("state") ?? "";

          if (!code || !state) {
            throw new APIError("BAD_REQUEST", { message: "Missing WorkOS SSO code or state" });
          }

          const db = drizzle(env.DB, { schema });
          const statePayload = await consumeState(env, db, state);
          if (!statePayload) {
            throw new APIError("BAD_REQUEST", { message: "Invalid or expired WorkOS SSO state" });
          }

          const profile = await authenticateWorkosCode(env, code);
          if (profile.organization_id !== statePayload.workosOrganizationId) {
            throw new APIError("FORBIDDEN", {
              message: "WorkOS organization mismatch on SSO callback",
            });
          }

          const emailDomain = extractEmailDomain(profile.email);
          if (!emailDomain) {
            throw new APIError("FORBIDDEN", { message: "Invalid email returned by WorkOS SSO" });
          }

          const verifiedDomain = await db
            .select({ id: ssoDomains.id })
            .from(ssoDomains)
            .where(
              and(
                eq(ssoDomains.orgId, statePayload.orgId),
                eq(ssoDomains.domain, emailDomain),
                eq(ssoDomains.verified, true),
              ),
            )
            .limit(1)
            .get();

          if (!verifiedDomain) {
            throw new APIError("FORBIDDEN", {
              message: "Email domain is not verified for this organization",
            });
          }

          const { user } = await linkWorkosProfileToUserAndOrg(db, {
            orgId: statePayload.orgId,
            profile,
            env,
          });

          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });

          return ctx.redirect(statePayload.callbackURL || "/");
        },
      ),
    },
  };
}
