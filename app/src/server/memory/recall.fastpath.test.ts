/**
 * Tests and micro-benchmarks for Step 2.2:
 * Decoupling Llama 3.3 70B & Llama 3.1 8B from synchronous recall_context.
 *
 * Run: npx vitest run src/server/memory/recall.fastpath.test.ts
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isDeepModeAllowed,
  deduplicateMemoriesDeterministically,
  formatFastContext,
  rrfScore,
  recencyScore,
  decayFactor,
  estimateDeepModeTokens,
} from "./recallFastPath";

// ─── Section 1: Pure Fast-Path Helpers ──────────────────────────────────────

describe("recallFastPath pure helpers", () => {
  it("gates deep mode strictly to Scale and Enterprise tiers", () => {
    expect(isDeepModeAllowed("free")).toBe(false);
    expect(isDeepModeAllowed("business")).toBe(false);
    expect(isDeepModeAllowed("business_comp")).toBe(false);
    expect(isDeepModeAllowed(null)).toBe(false);
    expect(isDeepModeAllowed(undefined)).toBe(false);
    expect(isDeepModeAllowed("scale")).toBe(true);
    expect(isDeepModeAllowed("enterprise")).toBe(true);
  });

  it("deduplicates memories deterministically by ID and normalized fact text", () => {
    const input = [
      { id: "m1", fact: "Use Drizzle ORM with D1", authorityType: "authoritative" },
      { id: "m1", fact: "Use Drizzle ORM with D1", authorityType: "authoritative" },
      { id: "m2", fact: "  use   drizzle orm with d1 ", authorityType: "contributed" },
      { id: "m3", fact: "Always validate MCP payloads with Zod", authorityType: "contributed" },
    ];

    const deduped = deduplicateMemoriesDeterministically(input);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((d) => d.id)).toEqual(["m1", "m3"]);
  });

  it("formats fast context deterministically grouped by category without LLM calls", () => {
    const out = formatFastContext([
      { fact: "Use TypeScript strict mode", category: "rules", tags: "#ts", authorityType: "authoritative" },
      { fact: "Locker SaaS migration", category: "projects", tags: "#saas", authorityType: "contributed" },
      { fact: "Prefers dark mode", category: "references", tags: "", authorityType: "contributed" },
    ]);

    expect(out).toContain("## rules");
    expect(out).toContain("- [rules [authoritative] [tags: #ts]] Use TypeScript strict mode");
    expect(out).toContain("## projects");
    expect(out).toContain("## references");
    expect(formatFastContext([])).toBe("");
  });

  it("computes RRF, recency score, decay factor, and deep token estimates", () => {
    expect(rrfScore([0, 0])).toBeCloseTo(2 / 61, 8);
    expect(recencyScore(Date.now())).toBeGreaterThan(0.99);
    expect(decayFactor(null, 0)).toBe(1.0);
    expect(estimateDeepModeTokens("test", ["fact one", "fact two"], "summary")).toBeGreaterThan(0);
  });
});

// ─── Section 2: MCP recall_context Integration & Zero-70B/8B Verification ───

const mockState = vi.hoisted(() => ({
  planId: "free" as string,
  dbRows: [] as any[],
  auditCalls: [] as any[],
  tokenUsageCalls: [] as any[],
  aiCalls: [] as Array<{ model: string; input: any }>,
}));

vi.mock("~/server/auth", () => ({
  createAuth: vi.fn(async () => ({
    api: {
      getSession: vi.fn(async () => ({
        user: { id: "user-1" },
        session: { token: "sess-1" },
      })),
    },
  })),
}));

vi.mock("drizzle-orm/d1", () => ({
  drizzle: vi.fn(() => ({
    select: () => ({
      from: () => ({
        where: () => ({
          all: async () => mockState.dbRows,
          limit: () => ({ all: async () => [] }),
          get: async () => null,
        }),
        all: async () => mockState.dbRows,
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          run: async () => ({}),
        }),
      }),
    }),
  })),
}));

vi.mock("~/server/enterprise", () => ({
  getUserOrg: vi.fn(async () => null),
  verifyVaultAccess: vi.fn(async () => ({ allowed: true, orgId: null })),
  checkQuota: vi.fn(async () => ({ allowed: true })),
  logTokenUsage: vi.fn(async (_db: any, tokenId: string, op: string, tokens: number) => {
    mockState.tokenUsageCalls.push({ tokenId, op, tokens });
  }),
  logAudit: vi.fn(async (_db: any, entry: any) => {
    mockState.auditCalls.push(entry);
  }),
  estimateEmbeddingTokens: vi.fn((text: string) => Math.max(1, Math.ceil(text.length / 4))),
  parseScope: vi.fn(() => ({ scopeType: "personal", scopeId: null })),
}));

vi.mock("~/server/planGate", () => ({
  getUserEffectivePlan: vi.fn(async () => ({ planId: mockState.planId, orgId: null })),
  isFeatureGloballyEnabled: vi.fn(async () => true),
}));

vi.mock("~/server/graphRag", () => ({
  extractGraphEntities: vi.fn(async () => []),
  persistGraphData: vi.fn(async () => {}),
  expandByEntityIds: vi.fn(async (_db: any, _entityIds: string[], vectorIds: string[]) => [
    ...vectorIds,
    "mem-graph-1",
  ]),
}));

vi.mock("~/server/crypto", () => ({
  verifyToken: vi.fn(async () => true),
  hashToken: vi.fn(async (s: string) => s),
  extractTokenPrefix: vi.fn(() => "lkr_"),
  getOrCreateVaultKey: vi.fn(async () => "fake-key"),
  decrypt: vi.fn(async (s: string) => s),
  encrypt: vi.fn(async (s: string) => s),
  isEncrypted: vi.fn(() => false),
  decryptEphemeral: vi.fn(async (s: string) => ({ get: () => s, drop: () => {} })),
  EphemeralPlaintext: class {
    constructor(private bytes: Uint8Array) {}
    get() {
      return new TextDecoder().decode(this.bytes);
    }
    drop() {}
  },
  computeBlindIndex: vi.fn(async () => "hash"),
  computeKeywordTokenHash: vi.fn(async () => "kw-hash"),
  buildKeywordBlindIndex: vi.fn(async () => "[]"),
}));

import { handleMcpRequest } from "~/routes/-_api.mcp";

function makeFakeEnv() {
  return {
    DB: {
      prepare: vi.fn(() => ({
        bind: () => ({
          first: async () => ({ count: 1 }),
          all: async () => ({ results: [] }),
          run: async () => ({}),
        }),
      })),
    } as any,
    RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    ENCRYPTION_KEY: "0".repeat(64),
    BETTER_AUTH_SECRET: "secret",
    VECTOR_INDEX: {
      query: vi.fn(async () => ({
        matches: [
          { id: "mem-1", score: 0.92, metadata: { entityIds: "ent-1" } },
          { id: "mem-2", score: 0.85, metadata: {} },
        ],
      })),
    } as any,
    AI: {
      run: vi.fn(async (model: string, input: any) => {
        mockState.aiCalls.push({ model, input });
        if (model === "@cf/baai/bge-m3") {
          return { shape: [[1, 3]], data: [[0.1, 0.2, 0.3]] };
        }
        if (model === "@cf/baai/bge-reranker-base") {
          const count = Array.isArray(input?.contexts) ? input.contexts.length : 0;
          return { data: Array.from({ length: count }, (_, i) => ({ score: 1 - i * 0.1 })) };
        }
        if (model === "@cf/meta/llama-3.1-8b-instruct-fp8") {
          return { response: "## rules\n- Synthesized deep context" };
        }
        throw new Error(`Unexpected model call in test: ${model}`);
      }),
    } as any,
  } as any;
}

function makeRecallRequest(args: Record<string, unknown>) {
  return new Request("https://locker.example.com/api/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "recall_context", arguments: args },
    }),
  });
}

describe("MCP recall_context fast-path & tier gating", () => {
  beforeEach(() => {
    mockState.planId = "free";
    mockState.auditCalls = [];
    mockState.tokenUsageCalls = [];
    mockState.aiCalls = [];
    const now = Date.now();
    mockState.dbRows = [
      {
        id: "mem-1",
        userId: "user-1",
        fact: "Use Cloudflare D1 with Drizzle ORM",
        category: "rules",
        tags: "#db",
        timestamp: now - 1000,
        isActive: true,
        projectKey: null,
        scopeType: "personal",
        scopeId: null,
        isLocked: false,
        authorityType: "authoritative",
        isQuarantined: false,
        lastAccessedAt: now - 500,
        accessCount: 2,
        keyword_blind_index: null,
      },
      {
        id: "mem-2",
        userId: "user-1",
        fact: "Use Cloudflare D1 with Drizzle ORM", // intentional duplicate fact
        category: "rules",
        tags: "#db",
        timestamp: now - 2000,
        isActive: true,
        projectKey: null,
        scopeType: "personal",
        scopeId: null,
        isLocked: false,
        authorityType: "contributed",
        isQuarantined: false,
        lastAccessedAt: null,
        accessCount: 0,
        keyword_blind_index: null,
      },
      {
        id: "mem-graph-1",
        userId: "user-1",
        fact: "Vectorize stores 1024-dim bge-m3 embeddings",
        category: "references",
        tags: "#vectorize",
        timestamp: now - 5000,
        isActive: true,
        projectKey: null,
        scopeType: "personal",
        scopeId: null,
        isLocked: false,
        authorityType: "contributed",
        isQuarantined: false,
        lastAccessedAt: null,
        accessCount: 0,
        keyword_blind_index: null,
      },
    ];
  });

  it("default recall_context makes ZERO 70B, 8B, or cross-encoder calls (bge-m3 only)", async () => {
    const env = makeFakeEnv();
    const res = await handleMcpRequest(
      makeRecallRequest({ query: "Cloudflare D1 Drizzle" }),
      env,
      {} as ExecutionContext,
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    const payload = JSON.parse(json.result.content[0].text);

    // Deterministic deduplication removed duplicate mem-2
    expect(payload.results.map((r: any) => r.id)).toEqual(["mem-1", "mem-graph-1"]);
    expect(payload.context).toContain("## rules");
    expect(payload.context).toContain("Use Cloudflare D1 with Drizzle ORM");

    // Verify ONLY bge-m3 was called — zero 70B, zero 8B, zero bge-reranker-base
    const calledModels = mockState.aiCalls.map((c) => c.model);
    expect(calledModels).toEqual(["@cf/baai/bge-m3"]);
    expect(calledModels).not.toContain("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    expect(calledModels).not.toContain("@cf/meta/llama-3.1-8b-instruct-fp8");
    expect(calledModels).not.toContain("@cf/baai/bge-reranker-base");

    // Verify latency and estimated token usage are logged
    expect(mockState.auditCalls).toHaveLength(1);
    expect(mockState.auditCalls[0].metadata).toMatchObject({
      mode: "fast",
      matchCount: 2,
    });
    expect(typeof mockState.auditCalls[0].metadata.latencyMs).toBe("number");
    expect(mockState.auditCalls[0].metadata.estimatedTokens).toBeGreaterThan(0);
    expect(mockState.tokenUsageCalls).toHaveLength(1);
  });

  it("gates mode='deep' to Scale/Enterprise tiers (rejects free and business)", async () => {
    const env = makeFakeEnv();

    for (const plan of ["free", "business"]) {
      mockState.planId = plan;
      mockState.aiCalls = [];
      const res = await handleMcpRequest(
        makeRecallRequest({ query: "Cloudflare D1", mode: "deep" }),
        env,
        {} as ExecutionContext,
      );
      const json = (await res.json()) as any;
      expect(json.error?.code).toBe(-32005);
      expect(json.error?.message).toContain("Scale or Enterprise");
      expect(mockState.aiCalls).toHaveLength(0);
    }
  });

  it("allows mode='deep' on Enterprise tier and runs reranker + 8B synthesis", async () => {
    mockState.planId = "enterprise";
    const env = makeFakeEnv();

    const res = await handleMcpRequest(
      makeRecallRequest({ query: "Cloudflare D1", mode: "deep" }),
      env,
      {} as ExecutionContext,
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    const payload = JSON.parse(json.result.content[0].text);
    expect(payload.context).toBe("## rules\n- Synthesized deep context");

    const calledModels = mockState.aiCalls.map((c) => c.model);
    expect(calledModels).toContain("@cf/baai/bge-m3");
    expect(calledModels).toContain("@cf/baai/bge-reranker-base");
    expect(calledModels).toContain("@cf/meta/llama-3.1-8b-instruct-fp8");
    expect(mockState.auditCalls[0].metadata.mode).toBe("deep");
  });

  it("benchmark: 25 default fast-path recall_context calls execute with 0 LLM inference calls", async () => {
    const env = makeFakeEnv();
    const t0 = performance.now();

    for (let i = 0; i < 25; i++) {
      const res = await handleMcpRequest(
        makeRecallRequest({ query: `Cloudflare D1 query ${i}` }),
        env,
        {} as ExecutionContext,
      );
      expect(res.status).toBe(200);
    }

    const elapsedMs = performance.now() - t0;
    const llmCalls = mockState.aiCalls.filter(
      (c) =>
        c.model.includes("llama-3.3-70b") ||
        c.model.includes("llama-3.1-8b") ||
        c.model.includes("bge-reranker"),
    );

    expect(llmCalls).toHaveLength(0);
    expect(mockState.aiCalls).toHaveLength(25); // exactly 1 bge-m3 call per recall
    expect(elapsedMs).toBeLessThan(5000);
  });
});
