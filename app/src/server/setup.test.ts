/**
 * Tests for src/server/setup.ts
 *
 * Coverage:
 *   ensureDemoUser
 *     1. skips when DEMO_EMAIL is absent
 *     2. skips when DEMO_PASSWORD is absent
 *     3. skips when user already exists
 *     4. creates user, plan, account, and memories when none exist
 *
 *   runSetup
 *     5. returns skipped when env vars are absent
 *     6. surfaces individual errors as skipped without crashing the orchestrator
 *
 * Run: npx vitest run src/server/setup.test.ts
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { ensureDemoUser, runSetup } from "./setup";

// ── Module mocks ──────────────────────────────────────────────────────────────

// better-auth/crypto — hashPassword is only used in ensureDemoUser's create path
vi.mock("better-auth/crypto", () => ({
  hashPassword: vi.fn().mockResolvedValue("hashed-pw"),
}));

// crypto module — getOrCreateVaultKey + encrypt used in ensureDemoUser
vi.mock("~/server/crypto", () => ({
  getOrCreateVaultKey: vi.fn().mockResolvedValue("vault-key"),
  encrypt: vi.fn().mockResolvedValue("encrypted-fact"),
}));

// persistChunkedVectors — vectorize call, fire-and-forget
vi.mock("~/server/memory/_shared", () => ({
  persistChunkedVectors: vi.fn().mockResolvedValue(undefined),
}));

// drizzle — intercepted only in runSetup tests; unit tests receive db directly
vi.mock("drizzle-orm/d1", () => ({
  drizzle: vi.fn().mockReturnValue(makeMockDb({ existing: null })),
}));

// ── DB mock factory ───────────────────────────────────────────────────────────

function makeMockDb(opts: {
  existing: Record<string, unknown> | null;
  insertFn?: ReturnType<typeof vi.fn>;
  updateFn?: ReturnType<typeof vi.fn>;
}) {
  const insertMock = opts.insertFn ?? vi.fn().mockReturnValue({
    values: vi.fn().mockResolvedValue(undefined),
  });
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const updateMock = opts.updateFn
    ? opts.updateFn
    : vi.fn().mockReturnValue({ set: updateSet });

  return {
    query: {
      oauthClients: {
        findFirst: vi.fn().mockResolvedValue(opts.existing),
      },
      users: {
        findFirst: vi.fn().mockResolvedValue(opts.existing),
      },
    },
    insert: insertMock,
    update: updateMock,
    _updateSet: updateSet,
    _updateWhere: updateWhere,
  } as any;
}

function makeBaseEnv(overrides: Record<string, unknown> = {}): any {
  return {
    CLAUDE_CLIENT_ID: "test-client-id",
    CLAUDE_CLIENT_SECRET: null,
    DEMO_EMAIL: undefined,
    DEMO_PASSWORD: undefined,
    DB: {} as any,
    ENCRYPTION_KEY: "enc-key",
    AI: {} as any,
    VECTOR_INDEX: {} as any,
    ...overrides,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// ensureDemoUser
// ─────────────────────────────────────────────────────────────────────────────

describe("ensureDemoUser", () => {
  it("returns skipped when DEMO_EMAIL is absent", async () => {
    const db = makeMockDb({ existing: null });
    const env = makeBaseEnv({ DEMO_EMAIL: undefined, DEMO_PASSWORD: "pw" });
    const result = await ensureDemoUser(db, env);
    expect(result).toEqual({ status: "skipped" });
    expect(db.query.users.findFirst).not.toHaveBeenCalled();
  });

  it("returns skipped when DEMO_PASSWORD is absent", async () => {
    const db = makeMockDb({ existing: null });
    const env = makeBaseEnv({ DEMO_EMAIL: "demo@example.com", DEMO_PASSWORD: undefined });
    const result = await ensureDemoUser(db, env);
    expect(result).toEqual({ status: "skipped" });
    expect(db.query.users.findFirst).not.toHaveBeenCalled();
  });

  it("returns skipped when user already exists", async () => {
    const existingUser = { id: "demo_user_id_locker_dev", email: "demo@example.com" };
    const insertMock = vi.fn();
    const db = makeMockDb({ existing: existingUser, insertFn: insertMock });
    const env = makeBaseEnv({ DEMO_EMAIL: "demo@example.com", DEMO_PASSWORD: "secret" });

    const result = await ensureDemoUser(db, env);

    expect(result).toEqual({ status: "skipped" });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("creates user, plan, account, and memories when none exist", async () => {
    const insertValues = vi.fn().mockResolvedValue(undefined);
    const insertMock = vi.fn().mockReturnValue({ values: insertValues });
    // findFirst returns null → user does not exist yet
    const db = {
      query: {
        users: { findFirst: vi.fn().mockResolvedValue(null) },
      },
      insert: insertMock,
    } as any;

    const env = makeBaseEnv({
      DEMO_EMAIL: "demo@example.com",
      DEMO_PASSWORD: "secret",
    });

    const result = await ensureDemoUser(db, env);

    expect(result).toEqual({ status: "created" });

    // insert should be called for: users, userPlans, accounts, and 3× memories
    expect(insertMock.mock.calls.length).toBeGreaterThanOrEqual(4);

    // First insert call must be for the user row
    const firstCallArg = insertMock.mock.calls[0][0];
    // The schema table object is passed — we can't deep-equal it, but values() was called
    expect(insertValues).toHaveBeenCalled();
    const userInsert = insertValues.mock.calls[0][0];
    expect(userInsert.email).toBe("demo@example.com");
    expect(userInsert.id).toBe("demo_user_id_locker_dev");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// runSetup
// ─────────────────────────────────────────────────────────────────────────────

describe("runSetup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns skipped/skipped when required env vars are absent", async () => {
    // drizzle mock returns a db that findFirst → null for both
    const { drizzle } = await import("drizzle-orm/d1");
    vi.mocked(drizzle).mockReturnValue(makeMockDb({ existing: null }) as any);

    const env = makeBaseEnv({
      CLAUDE_CLIENT_ID: undefined,
      DEMO_EMAIL: undefined,
      DEMO_PASSWORD: undefined,
    });

    const result = await runSetup(env);
    expect(result.demoUser).toEqual({ status: "skipped" });
  });

  it("surfaces individual task errors as skipped without crashing", async () => {
    const { drizzle } = await import("drizzle-orm/d1");
    // Make the db throw on users.findFirst
    const badDb = {
      query: {
        users: { findFirst: vi.fn().mockRejectedValue(new Error("D1 connection failed")) },
      },
      insert: vi.fn(),
      update: vi.fn(),
    } as any;
    vi.mocked(drizzle).mockReturnValue(badDb);

    const env = makeBaseEnv({
      DEMO_EMAIL: "demo@example.com",
      DEMO_PASSWORD: "pw",
    });

    const result = await runSetup(env);
    expect(result.demoUser).toEqual({ status: "skipped" });
  });
});
