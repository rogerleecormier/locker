-- Down migration (rollback): Control-Plane Tenant D1 Shard Registry & Warm Pool
DROP INDEX IF EXISTS idx_d1_warm_pool_shard;
DROP TABLE IF EXISTS d1_warm_pool;
DROP INDEX IF EXISTS idx_tenant_databases_status;
DROP INDEX IF EXISTS idx_tenant_databases_shard_binding;
DROP TABLE IF EXISTS tenant_databases;
DROP TABLE IF EXISTS d1_shard_workers;
