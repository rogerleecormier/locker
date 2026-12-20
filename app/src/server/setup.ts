/**
 * One-time deployment setup: demo user provisioning.
 *
 * Legacy static OAuth client seeding (ensureClaudeOAuthClient) has been retired
 * in favor of OAuth 2.1 Client ID Metadata Documents (CIMD) via @better-auth/cimd.
 *
 * This module is intentionally decoupled from the request lifecycle. It is
 * invoked from three places — never from createAuth or any request handler:
 *   1. POST /api/admin/setup  (deploy scripts, manual ops)
 *   2. The Cloudflare scheduled handler (daily cron, via ctx.waitUntil)
 *   3. Optionally: a local migration script run via wrangler
 *
 * All operations are idempotent — safe to run multiple times.
 */

import { drizzle } from "drizzle-orm/d1";
import * as schema from "~/db/schema";
import type { CloudflareEnv } from "~/types/cloudflare";
import { persistChunkedVectors } from "~/server/memory/_shared";

type SchemaDb = ReturnType<typeof drizzle<typeof schema>>;

// ── Demo user ─────────────────────────────────────────────────────────────────

export async function ensureDemoUser(
  db: SchemaDb,
  env: CloudflareEnv,
): Promise<{ status: "created" | "skipped" }> {
  const email = env.DEMO_EMAIL;
  const password = env.DEMO_PASSWORD;

  if (!email || !password) {
    return { status: "skipped" };
  }

  const existing = await db.query.users.findFirst({
    where: (u, { eq }) => eq(u.email, email),
  });

  if (existing) {
    return { status: "skipped" };
  }

  const userId = "demo_user_id_locker_dev";
  const { hashPassword } = await import("better-auth/crypto");
  const hashedPassword = await hashPassword(password);

  await db.insert(schema.users).values({
    id: userId,
    name: "Demo User",
    email,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await db.insert(schema.userPlans).values({
    userId,
    plan: "free",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await db.insert(schema.accounts).values({
    id: "demo_account_id_locker_dev",
    accountId: email,
    providerId: "credential",
    userId,
    password: hashedPassword,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  console.log("[setup] Seeded demo user account in D1.");

  const defaultMemories = [
    "Locker is a secure context and rule engine for AI-native engineering.",
    "Locker uses envelope encryption with AES-256-GCM for all memories.",
    "Locker integrates with Cursor, Claude Desktop, and Copilot via the Model Context Protocol (MCP).",
  ];

  const { getOrCreateVaultKey, encrypt } = await import("./crypto");
  const vaultKey = await getOrCreateVaultKey(env.DB, env.ENCRYPTION_KEY, userId);

  for (const text of defaultMemories) {
    const memId = crypto.randomUUID();
    const encryptedFact = await encrypt(text, vaultKey);

    await db.insert(schema.memories).values({
      id: memId,
      userId,
      fact: encryptedFact,
      category: "references",
      tags: "demo-default",
      timestamp: Date.now(),
      isActive: true,
      projectKey: "demo:default",
      scopeType: "personal",
      isLocked: false,
      authorityType: "contributed",
      isQuarantined: false,
    });

    await persistChunkedVectors(
      env.AI,
      env.DB,
      env.VECTOR_INDEX,
      memId,
      text,
      { userId, category: "references", tags: "demo-default", projectKey: "demo:default", entityIds: "" } as any,
    );
  }

  console.log("[setup] Seeded default sandbox memories in Vectorize.");
  return { status: "created" };
}

// ── Orchestrator ──────────────────────────────────────────────────────────────

export type SetupResult = {
  demoUser: { status: "created" | "skipped" };
};

export async function runSetup(env: CloudflareEnv): Promise<SetupResult> {
  const db = drizzle(env.DB, { schema });

  const [demoUser] = await Promise.allSettled([
    ensureDemoUser(db, env),
  ]);

  return {
    demoUser:
      demoUser.status === "fulfilled"
        ? demoUser.value
        : (() => { console.error("[setup] ensureDemoUser failed:", (demoUser as PromiseRejectedResult).reason); return { status: "skipped" as const }; })(),
  };
}
