// Barrel schema re-exporting both Control-Plane (CONTROL_DB) and Tenant-Vault (TENANT_DB)
// schemas so existing callers continue compiling unchanged during incremental rollout.
export * from "./controlSchema";
export * from "./tenantSchema";
