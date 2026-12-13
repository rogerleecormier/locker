import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// ── Tenant-Vault Drizzle Schema (TENANT_DB) ──────────────────────────────────
// Houses isolated per-org / per-personal-vault data.
// Cross-database foreign keys to CONTROL_DB tables (user, organizations,
// api_tokens) are intentionally omitted so SQLite PRAGMA foreign_keys = ON
// works cleanly inside each isolated tenant D1 database.

export const tenantSchemaMeta = sqliteTable("_schema_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const vaults = sqliteTable("vaults", {
  id: text("id").primaryKey(),
  orgId: text("orgId").notNull(),
  vaultId: text("vaultId").notNull().unique(),
  masterKekRef: text("masterKekRef").notNull(),
  provisionedAt: integer("provisionedAt").notNull(),
  status: text("status", { enum: ["active", "suspended", "deleted"] }).notNull().default("active"),
});

export const vaultKeys = sqliteTable("vault_keys", {
  vaultId: text("vault_id").primaryKey(),
  wrappedDek: text("wrapped_dek").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const byokConfigs = sqliteTable("byok_configs", {
  id: text("id").primaryKey(),
  orgId: text("orgId").notNull().unique(),
  keySource: text("keySource", { enum: ["local", "kms"] }).notNull(),
  kmsUrl: text("kmsUrl"),
  kmsKeyRef: text("kmsKeyRef"),
  kmsApiKeyHash: text("kmsApiKeyHash"),
  isActive: integer("isActive", { mode: "boolean" }).notNull().default(false),
  lastVerifiedAt: integer("lastVerifiedAt"),
  createdAt: integer("createdAt").notNull(),
  updatedAt: integer("updatedAt").notNull(),
});

export const memories = sqliteTable("memories", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  orgId: text("orgId"),
  fact: text("fact").notNull(),
  category: text("category", { enum: ["rules", "projects", "references", "configs"] }).notNull(),
  tags: text("tags").notNull().default(""),
  timestamp: integer("timestamp").notNull(),
  isActive: integer("isActive", { mode: "boolean" }).notNull().default(true),
  projectKey: text("projectKey"),
  scopeType: text("scopeType", { enum: ["personal", "organization", "team"] }).notNull().default("personal"),
  scopeId: text("scopeId"),
  isLocked: integer("isLocked", { mode: "boolean" }).notNull().default(false),
  authorityType: text("authorityType", { enum: ["authoritative", "contributed"] }).notNull().default("contributed"),
  lastAccessedAt: integer("lastAccessedAt"),
  accessCount: integer("accessCount").notNull().default(0),
  isQuarantined: integer("isQuarantined", { mode: "boolean" }).notNull().default(false),
  sourceType: text("source_type", { enum: ["ui", "mcp"] }),
  blind_index_hash: text("blind_index_hash"),
  keyword_blind_index: text("keyword_blind_index"),
}, (t) => [
  index("idx_memories_blind_index").on(t.blind_index_hash),
  index("idx_memories_active_ts_id").on(t.isActive, t.timestamp, t.id),
]);

export const memoryVersions = sqliteTable("memory_versions", {
  id: text("id").primaryKey(),
  memoryId: text("memoryId").notNull().references(() => memories.id, { onDelete: "cascade" }),
  fact: text("fact").notNull(),
  category: text("category", { enum: ["rules", "projects", "references", "configs"] }).notNull(),
  tags: text("tags").notNull(),
  changedBy: text("changedBy").notNull(),
  changeReason: text("changeReason"),
  timestamp: integer("timestamp").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }),
});

export const memoryChunks = sqliteTable("memory_chunks", {
  id: text("id").primaryKey(),
  parentId: text("parentId").notNull().references(() => memories.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunkIndex").notNull(),
  startOffset: integer("startOffset").notNull(),
  createdAt: integer("createdAt").notNull(),
}, (t) => [
  index("idx_memory_chunks_parent").on(t.parentId),
]);

export const memoryGraphNodes = sqliteTable("memory_graph_nodes", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  projectKey: text("projectKey"),
  label: text("label").notNull(),
  type: text("type").notNull(),
  createdAt: integer("createdAt").notNull(),
});

export const memoryGraphEdges = sqliteTable("memory_graph_edges", {
  id: text("id").primaryKey(),
  memoryId: text("memoryId").notNull().references(() => memories.id, { onDelete: "cascade" }),
  sourceNodeId: text("sourceNodeId").notNull().references(() => memoryGraphNodes.id, { onDelete: "cascade" }),
  targetNodeId: text("targetNodeId").notNull().references(() => memoryGraphNodes.id, { onDelete: "cascade" }),
  relation: text("relation").notNull(),
  createdAt: integer("createdAt").notNull(),
});

export const memoryDependencies = sqliteTable("memory_dependencies", {
  id: text("id").primaryKey(),
  parentId: text("parentId").notNull().references(() => memories.id, { onDelete: "cascade" }),
  childId: text("childId").notNull().references(() => memories.id, { onDelete: "cascade" }),
  userId: text("userId").notNull(),
  relationType: text("relationType", {
    enum: ["implements", "depends_on", "extends", "overrides", "documents", "related_to", "contradiction"],
  }).notNull().default("related_to"),
  createdAt: integer("createdAt").notNull(),
}, (t) => [
  index("idx_memory_dependencies_parent").on(t.parentId),
  index("idx_memory_dependencies_child").on(t.childId),
]);

export const memoryConflicts = sqliteTable("memory_conflicts", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  scopeType: text("scopeType").notNull().default("personal"),
  scopeId: text("scopeId"),
  conflictType: text("conflictType", { enum: ["duplicate", "stale", "quarantined"] }).notNull(),
  fingerprint: text("fingerprint").notNull(),
  label: text("label").notNull(),
  reason: text("reason"),
  memoryIds: text("memoryIds").notNull(),
  memoryDetails: text("memoryDetails"),
  suggestedAction: text("suggestedAction", { enum: ["merge", "review", "delete"] }),
  status: text("status", { enum: ["open", "snoozed", "resolved"] }).notNull().default("open"),
  snoozeUntil: integer("snoozeUntil"),
  detectedAt: integer("detectedAt").notNull(),
  lastSeenAt: integer("lastSeenAt").notNull(),
  resolvedAt: integer("resolvedAt"),
}, (t) => [
  index("idx_memory_conflicts_user_scope").on(t.userId, t.scopeType, t.scopeId),
  index("idx_memory_conflicts_fingerprint").on(t.fingerprint),
  index("idx_memory_conflicts_status").on(t.status),
]);

export const memoryRecommendations = sqliteTable("memory_recommendations", {
  id: text("id").primaryKey(),
  orgId: text("orgId"),
  userId: text("userId").notNull(),
  fact: text("fact").notNull(),
  category: text("category", { enum: ["rules", "projects", "references", "configs"] }).notNull(),
  tags: text("tags").notNull().default(""),
  projectKey: text("projectKey"),
  scopeType: text("scopeType", { enum: ["personal", "organization", "team"] }).notNull().default("personal"),
  scopeId: text("scopeId"),
  recommendationType: text("recommendationType", { enum: ["add", "archive", "update", "delete"] }).notNull().default("add"),
  targetMemoryId: text("targetMemoryId").references(() => memories.id, { onDelete: "cascade" }),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  reviewedBy: text("reviewedBy"),
  reviewNotes: text("reviewNotes"),
  createdAt: integer("createdAt").notNull(),
  reviewedAt: integer("reviewedAt"),
  proposedFact: text("proposedFact"),
  proposedCategory: text("proposedCategory"),
  proposedTags: text("proposedTags"),
  agentContext: text("agentContext"),
});

export const credentials = sqliteTable("credentials", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  name: text("name").notNull(),
  encryptedValue: text("encryptedValue").notNull(),
  projectKey: text("projectKey"),
  scopeType: text("scopeType", { enum: ["personal", "organization", "team"] }).notNull().default("personal"),
  scopeId: text("scopeId"),
  createdAt: integer("createdAt").notNull(),
  updatedAt: integer("updatedAt").notNull(),
});

export const jitAccessRequests = sqliteTable("jit_access_requests", {
  id: text("id").primaryKey(),
  tokenId: text("tokenId").notNull(),
  userId: text("userId").notNull(),
  mcpMethod: text("mcpMethod").notNull(),
  mcpArgs: text("mcpArgs").notNull(),
  blockedMemoryIds: text("blockedMemoryIds").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "denied"] }).notNull().default("pending"),
  jitTokenHash: text("jitTokenHash"),
  jitExpiresAt: integer("jitExpiresAt"),
  agentTokenMetadata: text("agentTokenMetadata"),
  createdAt: integer("createdAt").notNull(),
  reviewedAt: integer("reviewedAt"),
  reviewedBy: text("reviewedBy"),
  reviewNotes: text("reviewNotes"),
}, (t) => [
  index("idx_jit_access_requests_token_status").on(t.tokenId, t.status),
  index("idx_jit_access_requests_status").on(t.status),
]);

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  orgId: text("orgId"),
  userId: text("userId").notNull(),
  tokenId: text("tokenId"),
  action: text("action").notNull(),
  memoryId: text("memoryId"),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  timestamp: integer("timestamp").notNull(),
  metadata: text("metadata"),
}, (t) => [
  index("idx_audit_logs_ts_id").on(t.timestamp, t.id),
]);

export const auditSnapshots = sqliteTable("audit_snapshots", {
  id: text("id").primaryKey(),
  vaultId: text("vaultId").notNull(),
  merkleRoot: text("merkleRoot").notNull(),
  timestamp: integer("timestamp").notNull(),
  memoryCount: integer("memoryCount").notNull(),
  snapshotHash: text("snapshotHash").notNull(),
  createdAt: integer("createdAt").notNull(),
}, (t) => [
  index("idx_audit_snapshots_vault_time").on(t.vaultId, t.timestamp),
  index("idx_audit_snapshots_root").on(t.merkleRoot),
]);

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  type: text("type").notNull().default("info"),
  status: text("status", { enum: ["unread", "read", "archived"] }).notNull().default("unread"),
  linkUrl: text("linkUrl"),
  createdAt: integer("createdAt").notNull(),
});

// ── Tenant-Vault Types ───────────────────────────────────────────────────────

export type Vault = typeof vaults.$inferSelect;
export type NewVault = typeof vaults.$inferInsert;
export type VaultKey = typeof vaultKeys.$inferSelect;
export type ByokConfig = typeof byokConfigs.$inferSelect;
export type NewByokConfig = typeof byokConfigs.$inferInsert;
export type Memory = typeof memories.$inferSelect;
export type NewMemory = typeof memories.$inferInsert;
export type MemoryVersion = typeof memoryVersions.$inferSelect;
export type MemoryChunk = typeof memoryChunks.$inferSelect;
export type NewMemoryChunk = typeof memoryChunks.$inferInsert;
export type MemoryGraphNode = typeof memoryGraphNodes.$inferSelect;
export type MemoryGraphEdge = typeof memoryGraphEdges.$inferSelect;
export type MemoryDependency = typeof memoryDependencies.$inferSelect;
export type NewMemoryDependency = typeof memoryDependencies.$inferInsert;
export type MemoryConflict = typeof memoryConflicts.$inferSelect;
export type NewMemoryConflict = typeof memoryConflicts.$inferInsert;
export type MemoryRecommendation = typeof memoryRecommendations.$inferSelect;
export type Credential = typeof credentials.$inferSelect;
export type NewCredential = typeof credentials.$inferInsert;
export type JitAccessRequest = typeof jitAccessRequests.$inferSelect;
export type NewJitAccessRequest = typeof jitAccessRequests.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
export type AuditSnapshot = typeof auditSnapshots.$inferSelect;
export type NewAuditSnapshot = typeof auditSnapshots.$inferInsert;
export type Notification = typeof notifications.$inferSelect;
