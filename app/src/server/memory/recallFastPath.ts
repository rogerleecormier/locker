import { PLANS, resolvePlan } from "~/lib/plans";

export const RRF_K = 60;
export const RECENCY_LAMBDA = 0.005;
export const DECAY_LAMBDA = 0.003;

export type RecallMode = "fast" | "deep";

export function rrfScore(ranks: number[]): number {
  return ranks.reduce((sum, r) => sum + 1 / (RRF_K + r + 1), 0);
}

export function recencyScore(timestamp: number): number {
  const ageDays = Math.max(0, (Date.now() - timestamp) / 86_400_000);
  return Math.exp(-RECENCY_LAMBDA * ageDays);
}

export function decayFactor(lastAccessedAt: number | null, accessCount: number): number {
  if (!lastAccessedAt || accessCount === 0) return 1.0;
  const daysSinceAccess = Math.max(0, (Date.now() - lastAccessedAt) / 86_400_000);
  const decayMultiplier = Math.exp(-DECAY_LAMBDA * daysSinceAccess);
  const accessCountBoost = Math.log(accessCount + 1);
  return decayMultiplier * (0.5 + 0.5 * Math.tanh(accessCountBoost / 5));
}

/**
 * Gate "deep" mode (cross-encoder reranking + LLM synthesis) to Scale/Enterprise tiers.
 */
export function isDeepModeAllowed(planId: string | null | undefined): boolean {
  if (!planId) return false;
  if (planId === "scale" || planId === "enterprise") return true;
  const resolved = resolvePlan(planId);
  return PLANS[resolved].features.priorityAI;
}

/**
 * Deterministic deduplication by memory ID and normalized fact text.
 * Preserves input order (authoritative and highest-RRF items should appear first).
 */
export function deduplicateMemoriesDeterministically<
  T extends { id: string; fact: string; authorityType?: string | null },
>(items: T[]): T[] {
  const seenIds = new Set<string>();
  const seenFacts = new Set<string>();
  const deduped: T[] = [];

  for (const item of items) {
    if (seenIds.has(item.id)) continue;
    const normalizedFact = item.fact.trim().toLowerCase().replace(/\s+/g, " ");
    if (normalizedFact.length > 0 && seenFacts.has(normalizedFact)) continue;
    seenIds.add(item.id);
    if (normalizedFact.length > 0) seenFacts.add(normalizedFact);
    deduped.push(item);
  }

  return deduped;
}

/**
 * Deterministic, zero-LLM context formatting grouped by category.
 * Used on the default "fast" recall_context hot path.
 */
export function formatFastContext(
  items: Array<{ fact: string; category: string; tags: string; authorityType?: string | null }>,
): string {
  if (items.length === 0) return "";

  const categoryOrder = ["rules", "projects", "references", "configs"];
  const grouped = new Map<string, typeof items>();

  for (const item of items) {
    const list = grouped.get(item.category) ?? [];
    list.push(item);
    grouped.set(item.category, list);
  }

  const sections: string[] = [];
  const allCategories = [
    ...categoryOrder.filter((c) => grouped.has(c)),
    ...Array.from(grouped.keys()).filter((c) => !categoryOrder.includes(c)),
  ];

  for (const cat of allCategories) {
    const group = grouped.get(cat)!;
    const lines = group.map((m) => {
      const auth = m.authorityType === "authoritative" ? " [authoritative]" : "";
      const tagStr = m.tags ? ` [tags: ${m.tags}]` : "";
      return `- [${m.category}${auth}${tagStr}] ${m.fact}`;
    });
    sections.push(`## ${cat}\n${lines.join("\n")}`);
  }

  return sections.join("\n\n");
}

/**
 * Estimate tokens consumed by deep-mode reranking and synthesis (~4 chars/token).
 */
export function estimateDeepModeTokens(
  query: string,
  contexts: string[],
  outputText: string,
): number {
  const inputChars =
    query.length + contexts.reduce((acc, c) => acc + c.length, 0);
  const totalChars = inputChars + outputText.length;
  return Math.max(1, Math.ceil(totalChars / 4));
}
