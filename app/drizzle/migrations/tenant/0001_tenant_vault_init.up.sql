-- Up migration: Isolated Tenant Vault D1 Schema v1
CREATE TABLE IF NOT EXISTS _schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY NOT NULL,
  orgId TEXT NOT NULL,
  vaultId TEXT NOT NULL UNIQUE,
  masterKekRef TEXT NOT NULL,
  provisionedAt INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted'))
);

CREATE TABLE IF NOT EXISTS vault_keys (
  vault_id TEXT PRIMARY KEY NOT NULL,
  wrapped_dek TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS byok_configs (
  id TEXT PRIMARY KEY NOT NULL,
  orgId TEXT NOT NULL UNIQUE,
  keySource TEXT NOT NULL CHECK (keySource IN ('local', 'kms')),
  kmsUrl TEXT,
  kmsKeyRef TEXT,
  kmsApiKeyHash TEXT,
  isActive INTEGER NOT NULL DEFAULT 0,
  lastVerifiedAt INTEGER,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL,
  orgId TEXT,
  fact TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('rules', 'projects', 'references', 'configs')),
  tags TEXT NOT NULL DEFAULT '',
  timestamp INTEGER NOT NULL,
  isActive INTEGER NOT NULL DEFAULT 1,
  projectKey TEXT,
  scopeType TEXT NOT NULL DEFAULT 'personal' CHECK (scopeType IN ('personal', 'organization', 'team')),
  scopeId TEXT,
  isLocked INTEGER NOT NULL DEFAULT 0,
  authorityType TEXT NOT NULL DEFAULT 'contributed' CHECK (authorityType IN ('authoritative', 'contributed')),
  lastAccessedAt INTEGER,
  accessCount INTEGER NOT NULL DEFAULT 0,
  isQuarantined INTEGER NOT NULL DEFAULT 0,
  source_type TEXT CHECK (source_type IN ('ui', 'mcp')),
  blind_index_hash TEXT,
  keyword_blind_index TEXT
);

CREATE INDEX IF NOT EXISTS idx_memories_blind_index ON memories(blind_index_hash);
CREATE INDEX IF NOT EXISTS idx_memories_active_ts_id ON memories(isActive, timestamp, id);

CREATE TABLE IF NOT EXISTS memory_versions (
  id TEXT PRIMARY KEY NOT NULL,
  memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  fact TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('rules', 'projects', 'references', 'configs')),
  tags TEXT NOT NULL,
  changedBy TEXT NOT NULL,
  changeReason TEXT,
  timestamp INTEGER NOT NULL,
  expiresAt INTEGER
);

CREATE TABLE IF NOT EXISTS memory_chunks (
  id TEXT PRIMARY KEY NOT NULL,
  parentId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  chunkIndex INTEGER NOT NULL,
  startOffset INTEGER NOT NULL,
  createdAt INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_chunks_parent ON memory_chunks(parentId);

CREATE TABLE IF NOT EXISTS memory_graph_nodes (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL,
  projectKey TEXT,
  label TEXT NOT NULL,
  type TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_graph_edges (
  id TEXT PRIMARY KEY NOT NULL,
  memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  sourceNodeId TEXT NOT NULL REFERENCES memory_graph_nodes(id) ON DELETE CASCADE,
  targetNodeId TEXT NOT NULL REFERENCES memory_graph_nodes(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_dependencies (
  id TEXT PRIMARY KEY NOT NULL,
  parentId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  childId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  userId TEXT NOT NULL,
  relationType TEXT NOT NULL DEFAULT 'related_to' CHECK (relationType IN ('implements', 'depends_on', 'extends', 'overrides', 'documents', 'related_to', 'contradiction')),
  createdAt INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_dependencies_parent ON memory_dependencies(parentId);
CREATE INDEX IF NOT EXISTS idx_memory_dependencies_child ON memory_dependencies(childId);

CREATE TABLE IF NOT EXISTS memory_conflicts (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL,
  scopeType TEXT NOT NULL DEFAULT 'personal',
  scopeId TEXT,
  conflictType TEXT NOT NULL CHECK (conflictType IN ('duplicate', 'stale', 'quarantined')),
  fingerprint TEXT NOT NULL,
  label TEXT NOT NULL,
  reason TEXT,
  memoryIds TEXT NOT NULL,
  memoryDetails TEXT,
  suggestedAction TEXT CHECK (suggestedAction IN ('merge', 'review', 'delete')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'snoozed', 'resolved')),
  snoozeUntil INTEGER,
  detectedAt INTEGER NOT NULL,
  lastSeenAt INTEGER NOT NULL,
  resolvedAt INTEGER
);

CREATE INDEX IF NOT EXISTS idx_memory_conflicts_user_scope ON memory_conflicts(userId, scopeType, scopeId);
CREATE INDEX IF NOT EXISTS idx_memory_conflicts_fingerprint ON memory_conflicts(fingerprint);
CREATE INDEX IF NOT EXISTS idx_memory_conflicts_status ON memory_conflicts(status);

CREATE TABLE IF NOT EXISTS memory_recommendations (
  id TEXT PRIMARY KEY NOT NULL,
  orgId TEXT,
  userId TEXT NOT NULL,
  fact TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('rules', 'projects', 'references', 'configs')),
  tags TEXT NOT NULL DEFAULT '',
  projectKey TEXT,
  scopeType TEXT NOT NULL DEFAULT 'personal' CHECK (scopeType IN ('personal', 'organization', 'team')),
  scopeId TEXT,
  recommendationType TEXT NOT NULL DEFAULT 'add' CHECK (recommendationType IN ('add', 'archive', 'update', 'delete')),
  targetMemoryId TEXT REFERENCES memories(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewedBy TEXT,
  reviewNotes TEXT,
  createdAt INTEGER NOT NULL,
  reviewedAt INTEGER,
  proposedFact TEXT,
  proposedCategory TEXT,
  proposedTags TEXT,
  agentContext TEXT
);

CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL,
  name TEXT NOT NULL,
  encryptedValue TEXT NOT NULL,
  projectKey TEXT,
  scopeType TEXT NOT NULL DEFAULT 'personal' CHECK (scopeType IN ('personal', 'organization', 'team')),
  scopeId TEXT,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS jit_access_requests (
  id TEXT PRIMARY KEY NOT NULL,
  tokenId TEXT NOT NULL,
  userId TEXT NOT NULL,
  mcpMethod TEXT NOT NULL,
  mcpArgs TEXT NOT NULL,
  blockedMemoryIds TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  jitTokenHash TEXT,
  jitExpiresAt INTEGER,
  agentTokenMetadata TEXT,
  createdAt INTEGER NOT NULL,
  reviewedAt INTEGER,
  reviewedBy TEXT,
  reviewNotes TEXT
);

CREATE INDEX IF NOT EXISTS idx_jit_access_requests_token_status ON jit_access_requests(tokenId, status);
CREATE INDEX IF NOT EXISTS idx_jit_access_requests_status ON jit_access_requests(status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  orgId TEXT,
  userId TEXT NOT NULL,
  tokenId TEXT,
  action TEXT NOT NULL,
  memoryId TEXT,
  ipAddress TEXT,
  userAgent TEXT,
  timestamp INTEGER NOT NULL,
  metadata TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ts_id ON audit_logs(timestamp, id);

CREATE TABLE IF NOT EXISTS audit_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  vaultId TEXT NOT NULL,
  merkleRoot TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  memoryCount INTEGER NOT NULL,
  snapshotHash TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_snapshots_vault_time ON audit_snapshots(vaultId, timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_snapshots_root ON audit_snapshots(merkleRoot);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY NOT NULL,
  userId TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'archived')),
  linkUrl TEXT,
  createdAt INTEGER NOT NULL
);

INSERT OR REPLACE INTO _schema_meta (key, value, updated_at) VALUES ('schema_version', '1', 0);
