import { drizzle } from "drizzle-orm/d1";
import { and, eq, lt } from "drizzle-orm";
import { auditLogs, organizations, orgQuotas } from "~/db/schema";
import { getOrgAuditRetentionDays } from "~/server/planGate";
import type { CloudflareEnv } from "~/types/cloudflare";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Prunes org-scoped audit_logs older than each organization's plan retention window:
 *   - Sandbox: 7 days
 *   - Team / Agency Core: 90 days
 *   - Scale / Compliance: 365 days
 *   - Enterprise BYOC: Infinity (no automatic pruning)
 */
export async function handleAuditLogCleanup(
  env: CloudflareEnv,
  _ctx?: ExecutionContext
): Promise<{ totalDeleted: number; orgsProcessed: number }> {
  const db = drizzle(env.DB, { schema: { auditLogs, organizations, orgQuotas } });
  const orgs = await db.select({ id: organizations.id }).from(organizations).all();

  let totalDeleted = 0;

  for (const org of orgs) {
    const retentionDays = await getOrgAuditRetentionDays(db, org.id, env);
    if (!Number.isFinite(retentionDays)) {
      continue;
    }

    const cutoffTime = Date.now() - retentionDays * MS_PER_DAY;
    const deleted = await db
      .delete(auditLogs)
      .where(and(eq(auditLogs.orgId, org.id), lt(auditLogs.timestamp, cutoffTime)))
      .run();

    const changes = Number(deleted.meta?.changes ?? 0);
    if (changes > 0) {
      console.log(
        `[cleanup-audit-logs] Org ${org.id}: deleted ${changes} audit logs older than ${retentionDays}d`
      );
    }
    totalDeleted += changes;
  }

  console.log(
    `[cleanup-audit-logs] Processed ${orgs.length} orgs; total audit logs deleted: ${totalDeleted}`
  );
  return { totalDeleted, orgsProcessed: orgs.length };
}
