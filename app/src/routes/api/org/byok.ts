import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { byokConfigs, organizationMembers, orgQuotas, systemSettings } from "~/db/schema";
import { createAuth } from "~/server/auth";
import {
  requireOrgFeature,
  PlanGateError,
  FeatureDisabledError,
} from "~/server/planGate";
import type { CloudflareEnv } from "~/types/cloudflare";

const ByokPostSchema = z.discriminatedUnion("keySource", [
  z.object({
    keySource: z.literal("local"),
    masterKeyHash: z.string().min(16).max(512),
  }).strict(),
  z.object({
    keySource: z.literal("kms"),
    kmsUrl: z.string().url().max(2048),
    kmsKeyRef: z.string().max(512).optional(),
    kmsApiKeyHash: z.string().min(16).max(512),
  }).strict(),
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Handles GET/POST/DELETE /api/org/:orgId/byok.
 * Requires org admin/owner role and `byokEncryption` plan feature (Scale / Enterprise BYOC).
 */
export async function handleByokRequest(
  request: Request,
  env: CloudflareEnv,
  orgId: string
): Promise<Response> {
  if (!z.string().uuid().safeParse(orgId).success) {
    return json({ error: "Invalid organization ID" }, 400);
  }

  try {
    const auth = await createAuth(env);
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) {
      return json({ error: "Unauthorized" }, 401);
    }

    const db = drizzle(env.DB, {
      schema: { byokConfigs, organizationMembers, orgQuotas, systemSettings },
    });

    const membership = await db
      .select({ role: organizationMembers.role })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.orgId, orgId),
          eq(organizationMembers.userId, session.user.id)
        )
      )
      .limit(1)
      .all();

    const role = membership[0]?.role;
    if (role !== "owner" && role !== "admin") {
      return json({ error: "Organization owner or admin access required" }, 403);
    }

    const { planId } = await requireOrgFeature(db, orgId, "byokEncryption", env);

    if (request.method === "GET") {
      const rows = await db
        .select({
          isActive: byokConfigs.isActive,
          keySource: byokConfigs.keySource,
          kmsUrl: byokConfigs.kmsUrl,
          kmsKeyRef: byokConfigs.kmsKeyRef,
          lastVerifiedAt: byokConfigs.lastVerifiedAt,
        })
        .from(byokConfigs)
        .where(eq(byokConfigs.orgId, orgId))
        .limit(1)
        .all();

      const row = rows[0];
      return json({
        isActive: row?.isActive ?? false,
        keySource: row?.keySource ?? null,
        kmsUrl: row?.kmsUrl ?? undefined,
        kmsKeyRef: row?.kmsKeyRef ?? undefined,
        lastVerifiedAt: row?.lastVerifiedAt ?? undefined,
      });
    }

    if (request.method === "POST") {
      const rawBody = await request.json().catch(() => null);
      const parsed = ByokPostSchema.safeParse(rawBody);
      if (!parsed.success) {
        return json({ error: parsed.error.issues[0]?.message ?? "Invalid BYOK configuration" }, 400);
      }

      const data = parsed.data;
      if (data.keySource === "kms" && planId !== "enterprise") {
        return json(
          { error: "External KMS integration requires the Enterprise BYOC plan." },
          403
        );
      }

      const now = Date.now();
      const values = {
        id: crypto.randomUUID(),
        orgId,
        keySource: data.keySource,
        kmsUrl: data.keySource === "kms" ? data.kmsUrl : null,
        kmsKeyRef: data.keySource === "kms" ? (data.kmsKeyRef ?? null) : null,
        kmsApiKeyHash:
          data.keySource === "kms" ? data.kmsApiKeyHash : data.masterKeyHash,
        isActive: true,
        lastVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      };

      await db
        .insert(byokConfigs)
        .values(values)
        .onConflictDoUpdate({
          target: byokConfigs.orgId,
          set: {
            keySource: values.keySource,
            kmsUrl: values.kmsUrl,
            kmsKeyRef: values.kmsKeyRef,
            kmsApiKeyHash: values.kmsApiKeyHash,
            isActive: true,
            lastVerifiedAt: now,
            updatedAt: now,
          },
        })
        .run();

      return json({
        isActive: true,
        keySource: values.keySource,
        kmsUrl: values.kmsUrl ?? undefined,
        lastVerifiedAt: now,
      });
    }

    if (request.method === "DELETE") {
      await db.delete(byokConfigs).where(eq(byokConfigs.orgId, orgId)).run();
      return json({ isActive: false, keySource: null });
    }

    return json({ error: "Method not allowed" }, 405);
  } catch (err) {
    if (err instanceof PlanGateError || err instanceof FeatureDisabledError) {
      return json({ error: err.message }, 403);
    }
    console.error("[byok] Error handling BYOK request:", err);
    return json({ error: "Internal server error" }, 500);
  }
}
