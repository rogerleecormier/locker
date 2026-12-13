/**
 * Integration tests for Memory Cascade Invalidation (`~/server/memory/cascade`).
 *
 * Uses an in-memory SQLite database (`node:sqlite`) wrapped in a Cloudflare D1-compatible
 * adapter that enforces D1's 100-bound-parameter limit per statement.
 *
 * Ports all scenarios from the legacy root scripts (`test-cascade-local.mjs` and
 * `test-cascade-via-wrangler.sh`) and fixes the three SQL defects present in the
 * original script:
 *   1. Parameterized prepared statements (`prepare().bind()`) instead of unbound `?` in `exec`.
 *   2. Proper array indexing (`deps[0]?.childId`) instead of `deps?.childId`.
 *   3. Unique dependency IDs generated in JS (`crypto.randomUUID()`) instead of SQLite `+` coercion.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import type { D1Database, D1PreparedStatement, D1Result } from "@cloudflare/workers-types";
import {
  invalidateMemoryCascade,
  recordMemoryDependency,
  getDirectDependents,
  getDirectDependencies,
  removeMemoryDependency,
  detectDependencyContradictions,
} from "~/server/memory/cascade";
import { memories, memoryDependencies, notifications, users } from "~/db/schema";

const D1_MAX_BOUND_PARAMS = 100;

function toSqlInput(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string" ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  return String(value);
}

/**
 * Creates an in-memory D1Database adapter backed by `node:sqlite` with the
 * production schema for `user`, `memories`, `memory_dependencies`, and `notifications`.
 */
function createInMemoryD1(): { d1: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  sqlite.exec(`
    CREATE TABLE user (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL DEFAULT 0,
      image TEXT,
      writePasscodeHash TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );

    CREATE TABLE memories (
      id TEXT PRIMARY KEY NOT NULL,
      userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      orgId TEXT,
      fact TEXT NOT NULL,
      category TEXT NOT NULL,
      tags TEXT NOT NULL DEFAULT '',
      timestamp INTEGER NOT NULL,
      isActive INTEGER NOT NULL DEFAULT 1,
      projectKey TEXT,
      scopeType TEXT NOT NULL DEFAULT 'personal',
      scopeId TEXT,
      isLocked INTEGER NOT NULL DEFAULT 0,
      authorityType TEXT NOT NULL DEFAULT 'contributed',
      lastAccessedAt INTEGER,
      accessCount INTEGER NOT NULL DEFAULT 0,
      isQuarantined INTEGER NOT NULL DEFAULT 0,
      source_type TEXT,
      blind_index_hash TEXT,
      keyword_blind_index TEXT
    );

    CREATE TABLE memory_dependencies (
      id TEXT PRIMARY KEY NOT NULL,
      parentId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      childId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      relationType TEXT NOT NULL DEFAULT 'related_to',
      createdAt INTEGER NOT NULL
    );

    CREATE TABLE notifications (
      id TEXT PRIMARY KEY NOT NULL,
      userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      status TEXT NOT NULL DEFAULT 'unread',
      linkUrl TEXT,
      createdAt INTEGER NOT NULL
    );
  `);

  function makeStatement(query: string, boundParams: SQLInputValue[] = []): D1PreparedStatement {
    const assertParamLimit = () => {
      if (boundParams.length > D1_MAX_BOUND_PARAMS) {
        throw new Error(
          `D1_ERROR: too many SQL variables (${boundParams.length} > ${D1_MAX_BOUND_PARAMS})`
        );
      }
    };

    return {
      bind(...values: unknown[]) {
        return makeStatement(query, values.map(toSqlInput));
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        assertParamLimit();
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...boundParams) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] as T) ?? null;
        }
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        assertParamLimit();
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...boundParams);
        return {
          results: [] as T[],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
            changed_db: Number(info.changes ?? 0) > 0,
            changes: Number(info.changes ?? 0),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        assertParamLimit();
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...boundParams) as T[];
        return {
          results: rows,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
        assertParamLimit();
        const stmt = sqlite.prepare(query);
        stmt.setReturnArrays(true);
        const rows = stmt.all(...boundParams) as unknown as unknown[][];
        if (options?.columnNames) {
          const cols = stmt.columns().map((c) => c.name);
          return [cols, ...rows] as T[];
        }
        return rows as T[];
      },
    } as unknown as D1PreparedStatement;
  }

  const d1 = {
    prepare(query: string) {
      return makeStatement(query);
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        results.push(await stmt.all<T>());
      }
      return results;
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  return { d1, sqlite };
}

async function seedUser(d1: D1Database, userId: string) {
  const db = drizzle(d1);
  const now = new Date();
  await db
    .insert(users)
    .values({
      id: userId,
      name: `Test User ${userId}`,
      email: `${userId}@example.com`,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

async function seedMemory(
  d1: D1Database,
  opts: {
    id: string;
    userId: string;
    fact: string;
    tags?: string;
    timestamp?: number;
  }
) {
  const db = drizzle(d1);
  await db
    .insert(memories)
    .values({
      id: opts.id,
      userId: opts.userId,
      fact: opts.fact,
      category: "rules",
      tags: opts.tags ?? "test",
      timestamp: opts.timestamp ?? Date.now(),
      isActive: true,
      projectKey: null,
      scopeType: "personal",
      scopeId: null,
      isQuarantined: false,
      blind_index_hash: null,
      keyword_blind_index: null,
    })
    .run();
}

describe("Memory Cascade Invalidation (SQLite/D1 Integration)", () => {
  let d1: D1Database;
  let sqlite: DatabaseSync;
  let userId: string;

  beforeEach(async () => {
    const setup = createInMemoryD1();
    d1 = setup.d1;
    sqlite = setup.sqlite;
    userId = `test-cascade-${crypto.randomUUID()}`;
    await seedUser(d1, userId);
  });

  afterEach(() => {
    sqlite.close();
  });

  it("single-child cascade: updating 'Use React 19' quarantines 'useActionState hook' via bound parameters and proper array indexing", async () => {
    const db = drizzle(d1);
    const parentId = `mem-parent-${crypto.randomUUID()}`;
    const childId = `mem-child-${crypto.randomUUID()}`;

    await seedMemory(d1, {
      id: parentId,
      userId,
      fact: "Use React 19 as the primary frontend framework",
      tags: "react, framework",
    });
    await seedMemory(d1, {
      id: childId,
      userId,
      fact: "The useActionState hook from React 19 improves form handling",
      tags: "react, hooks",
    });

    const recorded = await recordMemoryDependency(
      d1,
      parentId,
      childId,
      userId,
      "depends_on"
    );
    expect(recorded).toBe(true);

    // Fix #2 from test-cascade-local.mjs: index array results properly (`deps[0]?.childId`)
    const deps = await getDirectDependents(d1, parentId, userId);
    expect(deps).toHaveLength(1);
    expect(deps[0]?.childId).toBe(childId);
    expect(deps[0]?.relationType).toBe("depends_on");

    // Fix #1 from test-cascade-local.mjs: cascade.ts uses Drizzle prepared statements with bound parameters
    const result = await invalidateMemoryCascade(
      d1,
      parentId,
      userId,
      "Switched from React 19 to Vue 3"
    );

    expect(result.invalidatedParentId).toBe(parentId);
    expect(result.invalidatedCount).toBe(1);
    expect(result.affectedMemories).toHaveLength(1);
    expect(result.affectedMemories[0]).toMatchObject({
      id: childId,
      fact: "The useActionState hook from React 19 improves form handling",
      wasActive: true,
      relationType: "depends_on",
    });

    // Verify child memory is quarantined and parent is not
    const childRow = await db
      .select()
      .from(memories)
      .where(eq(memories.id, childId))
      .get();
    expect(childRow?.isQuarantined).toBe(true);
    expect(childRow?.lastAccessedAt).toBe(result.timestamp);

    const parentRow = await db
      .select()
      .from(memories)
      .where(eq(memories.id, parentId))
      .get();
    expect(parentRow?.isQuarantined).toBe(false);

    // Verify in-app notification was created
    const notifRows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .all();
    expect(notifRows).toHaveLength(1);
    expect(notifRows[0]?.title).toBe("Memory Cascade Invalidation");
  });

  it("multi-child branching cascade: generates unique JS dependency IDs without SQLite '+' PK collision", async () => {
    const db = drizzle(d1);
    const parentId = `mem-parent-multi-${crypto.randomUUID()}`;
    const child1Id = `mem-child1-${crypto.randomUUID()}`;
    const child2Id = `mem-child2-${crypto.randomUUID()}`;

    await seedMemory(d1, {
      id: parentId,
      userId,
      fact: "Use TypeScript for all projects",
      tags: "typescript",
    });
    await seedMemory(d1, {
      id: child1Id,
      userId,
      fact: "Configure tsconfig.json with strict mode",
      tags: "typescript, config",
    });
    await seedMemory(d1, {
      id: child2Id,
      userId,
      fact: "Use type guards for runtime safety",
      tags: "typescript, safety",
    });

    // Fix #3 from test-cascade-local.mjs: unique dependency IDs generated in JS (crypto.randomUUID)
    // instead of `'dep-multi-1-' + timestamp` which coerced to numeric addition in SQLite and collided.
    const ok1 = await recordMemoryDependency(d1, parentId, child1Id, userId, "implements");
    const ok2 = await recordMemoryDependency(d1, parentId, child2Id, userId, "depends_on");
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);

    const depRows = await db
      .select()
      .from(memoryDependencies)
      .where(eq(memoryDependencies.parentId, parentId))
      .all();
    expect(depRows).toHaveLength(2);
    expect(depRows[0]?.id).not.toBe(depRows[1]?.id);

    const result = await invalidateMemoryCascade(
      d1,
      parentId,
      userId,
      "Migrated to Rust"
    );

    expect(result.invalidatedCount).toBe(2);
    expect(result.affectedMemories.map((m) => m.id).sort()).toEqual(
      [child1Id, child2Id].sort()
    );

    const updatedChildren = await db
      .select()
      .from(memories)
      .where(eq(memories.userId, userId))
      .all();
    const quarantinedIds = updatedChildren
      .filter((m) => m.isQuarantined)
      .map((m) => m.id);
    expect(quarantinedIds.sort()).toEqual([child1Id, child2Id].sort());
  });

  it("multi-level transitive cascade: invalidates children, grandchildren, and great-grandchildren", async () => {
    const db = drizzle(d1);
    const rootId = `mem-root-${crypto.randomUUID()}`;
    const childId = `mem-child-${crypto.randomUUID()}`;
    const grandchildId = `mem-grandchild-${crypto.randomUUID()}`;
    const greatGrandchildId = `mem-great-grandchild-${crypto.randomUUID()}`;

    await seedMemory(d1, { id: rootId, userId, fact: "Use TypeScript for type safety" });
    await seedMemory(d1, { id: childId, userId, fact: "Enable strict mode in tsconfig" });
    await seedMemory(d1, { id: grandchildId, userId, fact: "Enable strictNullChecks" });
    await seedMemory(d1, { id: greatGrandchildId, userId, fact: "Avoid non-null assertions" });

    await recordMemoryDependency(d1, rootId, childId, userId, "depends_on");
    await recordMemoryDependency(d1, childId, grandchildId, userId, "implements");
    await recordMemoryDependency(d1, grandchildId, greatGrandchildId, userId, "extends");

    const result = await invalidateMemoryCascade(
      d1,
      rootId,
      userId,
      "Switched to Python"
    );

    expect(result.invalidatedCount).toBe(3);
    expect(result.affectedMemories.map((m) => m.id).sort()).toEqual(
      [childId, grandchildId, greatGrandchildId].sort()
    );

    for (const id of [childId, grandchildId, greatGrandchildId]) {
      const row = await db.select().from(memories).where(eq(memories.id, id)).get();
      expect(row?.isQuarantined).toBe(true);
    }

    const rootRow = await db.select().from(memories).where(eq(memories.id, rootId)).get();
    expect(rootRow?.isQuarantined).toBe(false);
  });

  it("chunks quarantine updates when descendants exceed Cloudflare D1's 100-bound-parameter limit", async () => {
    const db = drizzle(d1);
    const parentId = `mem-parent-bulk-${crypto.randomUUID()}`;
    const descendantCount = 150;
    const childIds: string[] = [];

    await seedMemory(d1, {
      id: parentId,
      userId,
      fact: "Core architecture rule with >100 dependents",
    });

    for (let i = 0; i < descendantCount; i++) {
      const childId = `mem-bulk-child-${i}-${crypto.randomUUID()}`;
      childIds.push(childId);
      await seedMemory(d1, {
        id: childId,
        userId,
        fact: `Dependent memory #${i}`,
      });
      const ok = await recordMemoryDependency(
        d1,
        parentId,
        childId,
        userId,
        "depends_on"
      );
      expect(ok).toBe(true);
    }

    // Our D1 adapter throws if any single SQL statement binds > 100 parameters.
    // Without chunking in cascade.ts, both SELECT and UPDATE IN (...) would fail here.
    const result = await invalidateMemoryCascade(
      d1,
      parentId,
      userId,
      "Bulk cascade exceeding D1 100-param limit"
    );

    expect(result.invalidatedCount).toBe(descendantCount);
    expect(result.affectedMemories).toHaveLength(descendantCount);

    const allRows = await db
      .select()
      .from(memories)
      .where(eq(memories.userId, userId))
      .all();
    const quarantinedSet = new Set(
      allRows.filter((r) => r.isQuarantined).map((r) => r.id)
    );

    expect(quarantinedSet.size).toBe(descendantCount);
    for (const id of childIds) {
      expect(quarantinedSet.has(id)).toBe(true);
    }
    expect(quarantinedSet.has(parentId)).toBe(false);
  });

  it("enforces user isolation and handles non-existent or isolated memories", async () => {
    const otherUser = `other-user-${crypto.randomUUID()}`;
    await seedUser(d1, otherUser);

    const parentId = `mem-isolated-parent-${crypto.randomUUID()}`;
    const childId = `mem-isolated-child-${crypto.randomUUID()}`;
    await seedMemory(d1, { id: parentId, userId, fact: "User 1 parent" });
    await seedMemory(d1, { id: childId, userId, fact: "User 1 child" });
    await recordMemoryDependency(d1, parentId, childId, userId, "depends_on");

    // Cross-user dependency creation is rejected
    const crossUserDep = await recordMemoryDependency(d1, parentId, childId, otherUser);
    expect(crossUserDep).toBe(false);

    // Cross-user cascade is a no-op
    const crossUserCascade = await invalidateMemoryCascade(d1, parentId, otherUser);
    expect(crossUserCascade.invalidatedCount).toBe(0);
    expect(crossUserCascade.affectedMemories).toHaveLength(0);

    // Non-existent parent is a no-op
    const missingCascade = await invalidateMemoryCascade(d1, "non-existent-id", userId);
    expect(missingCascade.invalidatedCount).toBe(0);
    expect(missingCascade.affectedMemories).toHaveLength(0);

    // Self-reference dependency is rejected
    expect(await recordMemoryDependency(d1, parentId, parentId, userId)).toBe(false);

    // Direct dependencies and removal
    expect(await getDirectDependencies(d1, childId, userId)).toHaveLength(1);
    expect(await removeMemoryDependency(d1, parentId, childId, userId)).toBe(true);
    expect(await getDirectDependents(d1, parentId, userId)).toHaveLength(0);
  });

  it("detects contradictions between updated parent fact and direct dependents", async () => {
    const parentId = `mem-contra-parent-${crypto.randomUUID()}`;
    const childId = `mem-contra-child-${crypto.randomUUID()}`;

    await seedMemory(d1, {
      id: parentId,
      userId,
      fact: "Use React 19",
    });
    await seedMemory(d1, {
      id: childId,
      userId,
      fact: "Use React for all UI components",
    });
    await recordMemoryDependency(d1, parentId, childId, userId, "implements");

    const contradictions = await detectDependencyContradictions(
      d1,
      parentId,
      "not use react",
      userId
    );
    expect(contradictions.length).toBeGreaterThanOrEqual(1);
    expect(contradictions[0]?.childId).toBe(childId);
  });
});
