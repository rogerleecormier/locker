import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const CONTROL_UP = path.resolve(__dirname, "../../drizzle/migrations/control/0001_tenant_registry.up.sql");
const CONTROL_DOWN = path.resolve(__dirname, "../../drizzle/migrations/control/0001_tenant_registry.down.sql");
const CONTROL_AUDIT_UP = path.resolve(__dirname, "../../drizzle/migrations/control/0002_control_audit_logs.up.sql");
const CONTROL_AUDIT_DOWN = path.resolve(__dirname, "../../drizzle/migrations/control/0002_control_audit_logs.down.sql");
const TENANT_UP = path.resolve(__dirname, "../../drizzle/migrations/tenant/0001_tenant_vault_init.up.sql");
const TENANT_DOWN = path.resolve(__dirname, "../../drizzle/migrations/tenant/0001_tenant_vault_init.down.sql");

describe("Control & Tenant SQL Migrations and Clean Rollbacks", () => {
  it("provides paired up and down migration files", () => {
    for (const file of [CONTROL_UP, CONTROL_DOWN, CONTROL_AUDIT_UP, CONTROL_AUDIT_DOWN, TENANT_UP, TENANT_DOWN]) {
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readFileSync(file, "utf8").trim().length).toBeGreaterThan(0);
    }
  });

  it("applies and cleanly rolls back control & tenant schemas in SQLite", async () => {
    let DatabaseSync: any = null;
    try {
      const sqliteMod = await import("node:sqlite");
      DatabaseSync = sqliteMod.DatabaseSync;
    } catch {
      // Fallback if Node runtime lacks node:sqlite
      return;
    }

    // 1. Control-plane up -> verify tables -> down -> verify clean teardown
    const controlDb = new DatabaseSync(":memory:");
    controlDb.exec("PRAGMA foreign_keys = ON;");
    controlDb.exec(fs.readFileSync(CONTROL_UP, "utf8"));
    controlDb.exec(fs.readFileSync(CONTROL_AUDIT_UP, "utf8"));

    const controlTables = controlDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r: { name: string }) => r.name);
    expect(controlTables).toEqual(["control_audit_logs", "d1_shard_workers", "d1_warm_pool", "tenant_databases"]);

    controlDb.exec(fs.readFileSync(CONTROL_AUDIT_DOWN, "utf8"));
    controlDb.exec(fs.readFileSync(CONTROL_DOWN, "utf8"));
    const controlAfterDown = controlDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all();
    expect(controlAfterDown).toHaveLength(0);
    controlDb.close();

    // 2. Tenant-vault up (with PRAGMA foreign_keys = ON, no cross-DB FKs) -> verify -> down -> clean
    const tenantDb = new DatabaseSync(":memory:");
    tenantDb.exec("PRAGMA foreign_keys = ON;");
    tenantDb.exec(fs.readFileSync(TENANT_UP, "utf8"));

    const tenantTables = tenantDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r: { name: string }) => r.name);
    expect(tenantTables).toContain("memories");
    expect(tenantTables).toContain("memory_dependencies");
    expect(tenantTables).toContain("audit_logs");
    expect(tenantTables).toContain("audit_snapshots");
    expect(tenantTables).not.toContain("user");
    expect(tenantTables).not.toContain("organizations");

    // Verify intra-tenant FK cascade works without any control-plane tables present
    tenantDb.exec(`
      INSERT INTO memories (id, userId, fact, category, timestamp) VALUES ('m1', 'u1', 'enc', 'rules', 1000);
      INSERT INTO memories (id, userId, fact, category, timestamp) VALUES ('m2', 'u1', 'enc2', 'rules', 1001);
      INSERT INTO memory_dependencies (id, parentId, childId, userId, createdAt) VALUES ('d1', 'm1', 'm2', 'u1', 1002);
    `);
    tenantDb.exec("DELETE FROM memories WHERE id = 'm1';");
    const remainingDeps = tenantDb.prepare("SELECT count(*) AS cnt FROM memory_dependencies").get() as { cnt: number };
    expect(remainingDeps.cnt).toBe(0);

    tenantDb.exec(fs.readFileSync(TENANT_DOWN, "utf8"));
    const tenantAfterDown = tenantDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all();
    expect(tenantAfterDown).toHaveLength(0);
    tenantDb.close();
  });
});
