-- Up migration: Control-Plane Tenant D1 Shard Registry & Warm Pool
CREATE TABLE IF NOT EXISTS d1_shard_workers (
  shard_worker_id TEXT PRIMARY KEY NOT NULL,
  service_binding TEXT NOT NULL UNIQUE,
  active_bindings_count INTEGER NOT NULL DEFAULT 0,
  max_bindings INTEGER NOT NULL DEFAULT 4000,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draining', 'full')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_databases (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  database_id TEXT NOT NULL UNIQUE,
  database_name TEXT NOT NULL,
  shard_worker_id TEXT NOT NULL REFERENCES d1_shard_workers(shard_worker_id),
  binding_name TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'provisioning', 'suspended', 'archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenant_databases_shard_binding ON tenant_databases(shard_worker_id, binding_name);
CREATE INDEX IF NOT EXISTS idx_tenant_databases_status ON tenant_databases(status);

CREATE TABLE IF NOT EXISTS d1_warm_pool (
  database_id TEXT PRIMARY KEY NOT NULL,
  database_name TEXT NOT NULL,
  shard_worker_id TEXT NOT NULL REFERENCES d1_shard_workers(shard_worker_id),
  binding_name TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_d1_warm_pool_shard ON d1_warm_pool(shard_worker_id);
