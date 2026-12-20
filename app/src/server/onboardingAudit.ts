import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import {
  organizations,
  organizationMembers,
  orgQuotas,
  projectAliases,
  apiTokens,
  vaults,
  memories,
  memoryRecommendations,
  auditLogs,
  notifications,
  MCP_PERM_RECALL,
} from "~/db/schema";
import type { CloudflareEnv } from "~/types/cloudflare";
import { requireSession } from "~/server/session";
import {
  getOrCreateVaultKey,
  encrypt,
  hashToken,
  extractTokenPrefix,
  computeBlindIndex,
  buildKeywordBlindIndex,
} from "~/server/crypto";
import {
  containsSensitiveData,
  classifySensitiveData,
  maskSensitiveData,
  type DlpTrigger,
} from "~/server/dlp";
import { sanitizeMemory } from "~/server/sanitization";
import { getUserEffectivePlan, PlanLimitError } from "~/server/planGate";
import { planHasFeature } from "~/lib/plans";
import { claimWarmPoolDatabase } from "~/server/tenantDb";

type CFContext = { cloudflare: { env: CloudflareEnv; ctx: ExecutionContext } };

export const LEAN_POINTER_BYTES = 1024;
const MAX_RULES_PER_FILE = 50;
const MAX_TOTAL_RULES = 100;

export type AuditInputFile = {
  filename: string;
  content: string;
};

export type FileBloatReport = {
  filename: string;
  bytes: number;
  tokens: number;
  isBloated: boolean;
  ruleCount: number;
};

export type TokenBloatSummary = {
  totalBytes: number;
  totalTokens: number;
  bloatedFileCount: number;
  pointerBytes: number;
  pointerTokens: number;
  savedTokens: number;
  files: FileBloatReport[];
};

export type QuarantinedFinding = {
  memoryId: string;
  filename: string;
  maskedFact: string;
  triggers: DlpTrigger[];
};

export type ConflictFinding = {
  recommendationId: string;
  targetMemoryId: string;
  conflictingMemoryId: string;
  targetFact: string;
  conflictingFact: string;
  targetFilename: string;
  conflictingFilename: string;
  reason: string;
};

export type RepoAuditReport = {
  orgId: string;
  projectKey: string;
  totalRulesParsed: number;
  committedCount: number;
  quarantinedCount: number;
  quarantinedFindings: QuarantinedFinding[];
  tokenBloat: TokenBloatSummary;
  conflicts: ConflictFinding[];
  recommendationCount: number;
  asyncQueueDispatched: boolean;
};

// ── Pure helpers (exported for unit testing) ─────────────────────────────────

/**
 * Parse an AGENTS.md, CLAUDE.md, .cursorrules, or markdown rule file into
 * discrete atomic rule statements.
 */
export function parseRuleFileEntries(filename: string, content: string): string[] {
  const lines = content.split(/\r?\n/);
  const rules: string[] = [];
  const seen = new Set<string>();
  let currentSection = "";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^[-*_]{3,}$/.test(trimmed)) continue;
    if (trimmed.startsWith("```")) continue;

    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      currentSection = headingMatch[1].trim();
      continue;
    }

    // Strip leading markdown list markers
    const cleaned = trimmed
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .trim();

    if (cleaned.length < 8) continue;

    // Prefix section context only when it's short and not already present
    const entry =
      currentSection &&
      currentSection.length <= 40 &&
      !cleaned.toLowerCase().includes(currentSection.toLowerCase()) &&
      !cleaned.includes(":")
        ? `[${currentSection}] ${cleaned}`
        : cleaned;

    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push(entry.slice(0, 2000));

    if (rules.length >= MAX_RULES_PER_FILE) break;
  }

  return rules;
}

/**
 * Compute byte & estimated token bloat across uploaded rule files against
 * Locker's <1 KB dynamic pointer standard.
 */
export function analyzeTokenBloat(
  files: Array<{ filename: string; content: string; ruleCount: number }>
): TokenBloatSummary {
  const encoder = new TextEncoder();
  const fileReports: FileBloatReport[] = files.map((f) => {
    const bytes = encoder.encode(f.content).length;
    const tokens = Math.ceil(f.content.length / 4);
    return {
      filename: f.filename,
      bytes,
      tokens,
      isBloated: bytes > LEAN_POINTER_BYTES,
      ruleCount: f.ruleCount,
    };
  });

  const totalBytes = fileReports.reduce((acc, f) => acc + f.bytes, 0);
  const totalTokens = fileReports.reduce((acc, f) => acc + f.tokens, 0);
  const bloatedFileCount = fileReports.filter((f) => f.isBloated).length;
  const pointerBytes = 512;
  const pointerTokens = 128;

  return {
    totalBytes,
    totalTokens,
    bloatedFileCount,
    pointerBytes,
    pointerTokens,
    savedTokens: Math.max(0, totalTokens - pointerTokens),
    files: fileReports,
  };
}

type ParsedRuleRef = {
  memoryId: string;
  filename: string;
  fact: string;
};

const NEGATIVE_DIRECTIVE_RE =
  /\b(never|do not|don't|dont|avoid|ban|banned|forbid|forbidden|prohibit|prohibited|must not|disallowed|disallow)\b/i;
const POSITIVE_DIRECTIVE_RE =
  /\b(always|must|use|prefer|require|required|enforce|standardize on|stick to)\b/i;

const EXCLUSIVE_DOMAINS: Array<{ domain: string; terms: string[] }> = [
  { domain: "package manager", terms: ["npm", "pnpm", "yarn", "bun"] },
  { domain: "date library", terms: ["moment", "moment.js", "date-fns", "dayjs", "luxon"] },
  { domain: "state management", terms: ["redux", "zustand", "jotai", "mobx", "recoil"] },
  { domain: "ORM", terms: ["drizzle", "prisma", "typeorm", "sequelize", "knex"] },
  { domain: "test runner", terms: ["vitest", "jest", "mocha", "ava"] },
  { domain: "CSS approach", terms: ["tailwind", "styled-components", "emotion", "css modules"] },
  { domain: "router", terms: ["tanstack router", "react-router", "next/navigation"] },
];

function extractDirectiveTargets(text: string): string[] {
  const lower = text.toLowerCase();
  const targets = new Set<string>();

  for (const group of EXCLUSIVE_DOMAINS) {
    for (const term of group.terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}\\b`, "i").test(lower)) {
        targets.add(term);
      }
    }
  }

  // Also capture explicit "use/avoid <identifier>" tokens (e.g. axios, fetch, lodash, graphql)
  const verbMatch = lower.matchAll(
    /\b(?:use|using|prefer|avoid|ban|never use|do not use)\s+([a-z0-9@._/-]{3,32})/g
  );
  for (const m of verbMatch) {
    const token = m[1].replace(/[.,;:!?]+$/, "");
    if (token && !["the", "for", "and", "with", "that", "this", "any", "all"].includes(token)) {
      targets.add(token);
    }
  }

  return Array.from(targets);
}

/**
 * Deterministic intra-batch contradiction detector for onboarding rule audits.
 * Catches polarity conflicts ("Always use X" vs "Never use X") and mutually
 * exclusive tooling choices ("Use npm" vs "Use pnpm").
 */
export function detectRuleConflictsDeterministic(
  rules: ParsedRuleRef[]
): Array<{
  target: ParsedRuleRef;
  conflicting: ParsedRuleRef;
  reason: string;
}> {
  const results: Array<{
    target: ParsedRuleRef;
    conflicting: ParsedRuleRef;
    reason: string;
  }> = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const a = rules[i];
      const b = rules[j];

      const aNeg = NEGATIVE_DIRECTIVE_RE.test(a.fact);
      const aPos = POSITIVE_DIRECTIVE_RE.test(a.fact);
      const bNeg = NEGATIVE_DIRECTIVE_RE.test(b.fact);
      const bPos = POSITIVE_DIRECTIVE_RE.test(b.fact);

      const targetsA = extractDirectiveTargets(a.fact);
      const targetsB = extractDirectiveTargets(b.fact);

      // 1. Direct polarity contradiction on the same target
      const sharedTargets = targetsA.filter((t) => targetsB.includes(t));
      if (sharedTargets.length > 0 && ((aPos && !aNeg && bNeg) || (bPos && !bNeg && aNeg))) {
        const pairKey = `${a.memoryId}:${b.memoryId}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          const target = aNeg ? b : a;
          const conflicting = aNeg ? a : b;
          results.push({
            target,
            conflicting,
            reason: `Contradictory directive on "${sharedTargets[0]}" between ${a.filename} and ${b.filename}: "${target.fact}" conflicts with "${conflicting.fact}"`,
          });
          continue;
        }
      }

      // 2. Mutually exclusive tooling in the same domain (both positive directives)
      if (aPos && !aNeg && bPos && !bNeg) {
        for (const group of EXCLUSIVE_DOMAINS) {
          const hitA = group.terms.find((t) => targetsA.includes(t));
          const hitB = group.terms.find((t) => targetsB.includes(t));
          if (hitA && hitB && hitA !== hitB) {
            const pairKey = `${a.memoryId}:${b.memoryId}`;
            if (!seenPairs.has(pairKey)) {
              seenPairs.add(pairKey);
              results.push({
                target: a,
                conflicting: b,
                reason: `Conflicting ${group.domain} rules (${hitA} vs ${hitB}) across ${a.filename} and ${b.filename}`,
              });
            }
            break;
          }
        }
      }
    }
  }

  return results;
}

// ── Helper: verify org admin/owner ───────────────────────────────────────────

async function requireOrgAdmin(
  db: ReturnType<typeof drizzle>,
  userId: string,
  orgId: string
): Promise<void> {
  const rows = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.orgId, orgId), eq(organizationMembers.userId, userId)))
    .limit(1)
    .all();
  const role = rows[0]?.role;
  if (role !== "owner" && role !== "admin") {
    throw new Error("Forbidden: Organization owner or admin access required.");
  }
}

function normalizeRepoSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
}

// ── Step 1: Provision Client/Project Vault ───────────────────────────────────

const CreateVaultSchema = z.object({
  name: z.string().min(2, "Vault name must be at least 2 characters").max(80).transform((s) => s.trim()),
  slug: z
    .string()
    .max(64)
    .optional()
    .transform((s) => (s ? s.trim().toLowerCase().replace(/[^a-z0-9-_]/g, "-") : "")),
});

export const createOnboardingClientVault = createServerFn({ method: "POST" })
  .inputValidator((data) => CreateVaultSchema.parse(data))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      orgId: string;
      orgName: string;
      projectKey: string;
      isolatedD1: boolean;
      dekProvisioned: boolean;
    }> => {
      const { env } = (context as unknown as CFContext).cloudflare;
      const user = await requireSession(env);
      const db = drizzle(env.DB, {
        schema: {
          organizations,
          organizationMembers,
          orgQuotas,
          vaults,
          projectAliases,
          auditLogs,
        },
      });

      // Allow 1 Sandbox org on free tier; require paid tier for additional orgs
      const { planId } = await getUserEffectivePlan(db, user.id);
      const existingOwned = await db
        .select({ orgId: organizationMembers.orgId })
        .from(organizationMembers)
        .where(eq(organizationMembers.userId, user.id))
        .all();

      if (existingOwned.length >= 1 && !planHasFeature(planId, "organizations")) {
        throw new PlanLimitError("Organizations", existingOwned.length, 1, planId);
      }

      const orgId = crypto.randomUUID();
      const projectKey = `org:${orgId}`;
      const now = Date.now();

      await db.insert(organizations).values({
        id: orgId,
        name: data.name,
        plan: planId === "sandbox" ? "sandbox" : planId === "enterprise" ? "enterprise" : planId === "scale" ? "scale" : "team",
        settings: JSON.stringify({ onboarding: { startedAt: now } }),
        createdAt: now,
      });

      await db.insert(organizationMembers).values({
        orgId,
        userId: user.id,
        role: "owner",
        joinedAt: now,
      });

      await db.insert(orgQuotas).values({
        orgId,
        plan: planId === "sandbox" ? "sandbox" : planId === "enterprise" ? "enterprise" : planId === "scale" ? "scale" : "team",
        monthlyMemories: planId === "sandbox" ? 1000 : 100000,
        monthlyRecalls: planId === "sandbox" ? 10000 : 1000000,
        monthlyCommits: planId === "sandbox" ? 2000 : 100000,
      });

      // Claim isolated D1 database from warm pool if configured
      let isolatedD1 = false;
      try {
        const route = await claimWarmPoolDatabase(env, projectKey);
        isolatedD1 = Boolean(route);
      } catch (err) {
        console.warn("[onboarding] warm pool claim skipped:", err);
      }

      // Provision vaults record (best-effort when running in legacy single-DB without tenant_vault_init) + AES-256 DEK
      try {
        await db.insert(vaults).values({
          id: crypto.randomUUID(),
          orgId,
          vaultId: projectKey,
          masterKekRef: "env:ENCRYPTION_KEY",
          provisionedAt: now,
          status: "active",
        });
      } catch (err) {
        const msg = `${err instanceof Error ? err.message : String(err)} ${String((err as any)?.cause?.message ?? "")}`;
        if (!msg.includes("no such table")) throw err;
      }

      await getOrCreateVaultKey(env.DB, env.ENCRYPTION_KEY, projectKey);

      if (data.slug) {
        await db.insert(projectAliases).values({
          id: crypto.randomUUID(),
          projectKey,
          aliasType: "slug",
          aliasValue: data.slug,
          userId: user.id,
          createdAt: now,
          updatedAt: now,
        });
      }

      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        orgId,
        userId: user.id,
        tokenId: "session",
        action: "create_client_vault",
        metadata: JSON.stringify({ orgName: data.name, isolatedD1 }),
        timestamp: now,
      });

      return {
        orgId,
        orgName: data.name,
        projectKey,
        isolatedD1,
        dekProvisioned: true,
      };
    }
  );

// ── Step 2: Connect GitHub Repo / Fetch Rule Files ───────────────────────────

const ConnectRepoSchema = z.object({
  orgId: z.string().min(1),
  repoInput: z.string().max(256).optional().default(""),
  fetchFromGithub: z.boolean().optional().default(false),
});

const CANDIDATE_RULE_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  ".cursorrules",
  ".github/copilot-instructions.md",
];

export const connectOnboardingRepo = createServerFn({ method: "POST" })
  .inputValidator((data) => ConnectRepoSchema.parse(data))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      aliasSaved: boolean;
      repoSlug: string | null;
      fetchedFiles: AuditInputFile[];
      note?: string;
    }> => {
      const { env } = (context as unknown as CFContext).cloudflare;
      const user = await requireSession(env);
      const db = drizzle(env.DB, {
        schema: { organizationMembers, projectAliases },
      });

      await requireOrgAdmin(db, user.id, data.orgId);

      const repoSlug = data.repoInput ? normalizeRepoSlug(data.repoInput) : "";
      if (!repoSlug) {
        return { aliasSaved: false, repoSlug: null, fetchedFiles: [] };
      }

      const projectKey = `org:${data.orgId}`;
      const now = Date.now();

      await db.insert(projectAliases).values({
        id: crypto.randomUUID(),
        projectKey,
        aliasType: "git_remote",
        aliasValue: `github.com/${repoSlug}`,
        userId: user.id,
        createdAt: now,
        updatedAt: now,
      });

      const fetchedFiles: AuditInputFile[] = [];
      if (data.fetchFromGithub && /^[\w.-]+\/[\w.-]+$/.test(repoSlug)) {
        for (const filename of CANDIDATE_RULE_FILES) {
          for (const branch of ["main", "master"]) {
            try {
              const url = `https://raw.githubusercontent.com/${repoSlug}/${branch}/${filename}`;
              const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
              if (res.ok) {
                const text = await res.text();
                if (text.trim().length > 0) {
                  fetchedFiles.push({ filename, content: text.slice(0, 64_000) });
                  break;
                }
              }
            } catch {
              // Ignore network/timeout errors and fall back to manual upload
            }
          }
        }
      }

      return {
        aliasSaved: true,
        repoSlug,
        fetchedFiles,
        note:
          data.fetchFromGithub && fetchedFiles.length === 0
            ? "Repository linked, but no public AGENTS.md, CLAUDE.md, or .cursorrules files were found. Upload or paste them below."
            : undefined,
      };
    }
  );

// ── Step 3: Run Instant Automated Rule Audit ─────────────────────────────────

const RunAuditSchema = z.object({
  orgId: z.string().min(1),
  files: z
    .array(
      z.object({
        filename: z.string().min(1).max(128),
        content: z.string().min(1).max(100_000),
      })
    )
    .min(1, "Provide at least one rule file to audit")
    .max(10),
});

export const runRepoRuleAudit = createServerFn({ method: "POST" })
  .inputValidator((data) => RunAuditSchema.parse(data))
  .handler(async ({ data, context }): Promise<RepoAuditReport> => {
    const { env } = (context as unknown as CFContext).cloudflare;
    const user = await requireSession(env);
    const db = drizzle(env.DB, {
      schema: {
        organizationMembers,
        memories,
        memoryRecommendations,
        auditLogs,
        notifications,
      },
    });

    await requireOrgAdmin(db, user.id, data.orgId);

    const projectKey = `org:${data.orgId}`;
    const vaultKey = await getOrCreateVaultKey(env.DB, env.ENCRYPTION_KEY, projectKey);
    const now = Date.now();

    const parsedByFile = data.files.map((f) => ({
      filename: f.filename,
      content: f.content,
      rules: parseRuleFileEntries(f.filename, f.content),
    }));

    const tokenBloat = analyzeTokenBloat(
      parsedByFile.map((f) => ({
        filename: f.filename,
        content: f.content,
        ruleCount: f.rules.length,
      }))
    );

    const quarantinedFindings: QuarantinedFinding[] = [];
    const cleanRules: ParsedRuleRef[] = [];
    let totalRulesParsed = 0;
    let asyncQueueDispatched = false;

    for (const file of parsedByFile) {
      for (const rawRule of file.rules) {
        if (totalRulesParsed >= MAX_TOTAL_RULES) break;
        totalRulesParsed++;

        const sanitizedFact = sanitizeMemory(rawRule);
        if (!sanitizedFact) continue;

        const isQuarantined = containsSensitiveData(sanitizedFact);
        const triggers = isQuarantined ? classifySensitiveData(sanitizedFact) : [];
        const memoryId = crypto.randomUUID();
        const tags = `onboarding,repo-audit,${file.filename.toLowerCase().replace(/[^a-z0-9._-]/g, "")}`;

        const encryptedFact = await encrypt(sanitizedFact, vaultKey);
        const blindIndex = await computeBlindIndex(projectKey, tags);
        const keywordIndex = isQuarantined
          ? null
          : await buildKeywordBlindIndex(projectKey, sanitizedFact);

        await db.insert(memories).values({
          id: memoryId,
          userId: user.id,
          orgId: data.orgId,
          fact: encryptedFact,
          category: "rules",
          tags,
          timestamp: now,
          isActive: true,
          projectKey,
          scopeType: "organization",
          scopeId: data.orgId,
          isLocked: false,
          authorityType: "authoritative",
          isQuarantined,
          sourceType: "ui",
          blind_index_hash: blindIndex,
          keyword_blind_index: keywordIndex,
        });

        if (isQuarantined) {
          quarantinedFindings.push({
            memoryId,
            filename: file.filename,
            maskedFact: maskSensitiveData(sanitizedFact),
            triggers,
          });
        } else {
          cleanRules.push({
            memoryId,
            filename: file.filename,
            fact: sanitizedFact,
          });

          if (env.ARCHIVE_QUEUE?.send) {
            try {
              await env.ARCHIVE_QUEUE.send({
                type: "contradiction_audit",
                userId: user.id,
                newFact: sanitizedFact,
                embedding: [],
                projectKey,
              });
              asyncQueueDispatched = true;
            } catch {
              // Non-fatal in local dev if queue binding is mocked/offline
            }
          }
        }
      }
    }

    // Immediate intra-batch contradiction detection -> populates Recommendation Queue
    const detectedConflicts = detectRuleConflictsDeterministic(cleanRules);
    const conflicts: ConflictFinding[] = [];

    for (const c of detectedConflicts) {
      const recommendationId = crypto.randomUUID();
      await db.insert(memoryRecommendations).values({
        id: recommendationId,
        orgId: data.orgId,
        userId: user.id,
        fact: c.target.fact,
        category: "rules",
        tags: `onboarding,repo-audit,${c.target.filename}`,
        projectKey,
        scopeType: "organization",
        scopeId: data.orgId,
        recommendationType: "archive",
        targetMemoryId: c.target.memoryId,
        status: "pending",
        reviewNotes: c.reason,
        createdAt: now,
      });

      conflicts.push({
        recommendationId,
        targetMemoryId: c.target.memoryId,
        conflictingMemoryId: c.conflicting.memoryId,
        targetFact: c.target.fact,
        conflictingFact: c.conflicting.fact,
        targetFilename: c.target.filename,
        conflictingFilename: c.conflicting.filename,
        reason: c.reason,
      });
    }

    if (conflicts.length > 0) {
      await db.insert(notifications).values({
        id: crypto.randomUUID(),
        userId: user.id,
        title: "Repo Health Audit: Conflicts Detected",
        message: `${conflicts.length} conflicting rule(s) queued in the Recommendation Queue for review.`,
        type: "contradiction_detected",
        status: "unread",
        linkUrl: "/organization?tab=recommendations",
        createdAt: now,
      });
    }

    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      orgId: data.orgId,
      userId: user.id,
      tokenId: "session",
      action: "repo_health_audit",
      metadata: JSON.stringify({
        files: data.files.map((f) => f.filename),
        totalRulesParsed,
        committedCount: cleanRules.length,
        quarantinedCount: quarantinedFindings.length,
        conflictCount: conflicts.length,
      }),
      timestamp: now,
    });

    return {
      orgId: data.orgId,
      projectKey,
      totalRulesParsed,
      committedCount: cleanRules.length,
      quarantinedCount: quarantinedFindings.length,
      quarantinedFindings,
      tokenBloat,
      conflicts,
      recommendationCount: conflicts.length,
      asyncQueueDispatched,
    };
  });

// ── Step 4: Enable PR Policy Gatekeeper (Warn-Only) & Generate CLI Command ───

const EnableGatekeeperSchema = z.object({
  orgId: z.string().min(1),
  mode: z.enum(["warn-only", "enforce"]).default("warn-only"),
  createToken: z.boolean().optional().default(true),
});

export const enableOnboardingGatekeeper = createServerFn({ method: "POST" })
  .inputValidator((data) => EnableGatekeeperSchema.parse(data))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      enabled: boolean;
      mode: "warn-only" | "enforce";
      cliCommand: string;
      token: string | null;
    }> => {
      const { env } = (context as unknown as CFContext).cloudflare;
      const user = await requireSession(env);
      const db = drizzle(env.DB, {
        schema: { organizations, organizationMembers, apiTokens, auditLogs },
      });

      await requireOrgAdmin(db, user.id, data.orgId);

      const orgRows = await db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, data.orgId))
        .limit(1)
        .all();

      let currentSettings: Record<string, unknown> = {};
      try {
        currentSettings = JSON.parse(orgRows[0]?.settings || "{}");
      } catch {
        currentSettings = {};
      }

      const now = Date.now();
      const updatedSettings = {
        ...currentSettings,
        prGatekeeper: {
          enabled: true,
          mode: data.mode,
          enabledAt: now,
        },
        onboarding: {
          ...((currentSettings.onboarding as Record<string, unknown>) ?? {}),
          completedAt: now,
        },
      };

      await db
        .update(organizations)
        .set({ settings: JSON.stringify(updatedSettings) })
        .where(eq(organizations.id, data.orgId));

      let rawToken: string | null = null;
      if (data.createToken) {
        const idHex = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
        const secretBytes = crypto.getRandomValues(new Uint8Array(16));
        const secretHex = Array.from(secretBytes)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        rawToken = `lkr_${idHex}_${secretHex}`;
        const tokenHash = await hashToken(rawToken);
        const tokenPrefix = extractTokenPrefix(rawToken);

        await db.insert(apiTokens).values({
          id: crypto.randomUUID(),
          userId: user.id,
          name: "PR Policy Gatekeeper & Sync",
          tokenHash,
          tokenPrefix,
          permissions: MCP_PERM_RECALL,
          scopeType: "organization",
          scopeId: data.orgId,
          tokenType: "agent",
          expiresAt: now + 365 * 24 * 60 * 60 * 1000,
          createdAt: now,
        });
      }

      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        orgId: data.orgId,
        userId: user.id,
        tokenId: "session",
        action: "enable_pr_gatekeeper",
        metadata: JSON.stringify({ mode: data.mode }),
        timestamp: now,
      });

      const projectKey = `org:${data.orgId}`;
      return {
        enabled: true,
        mode: data.mode,
        cliCommand: `npx locker-sync init --project ${projectKey}`,
        token: rawToken,
      };
    }
  );
