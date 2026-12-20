CREATE TABLE IF NOT EXISTS sso_configs (
  id TEXT PRIMARY KEY,
  orgId TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  idpEntityId TEXT,
  idpSsoUrl TEXT,
  idpCert TEXT,
  spEntityId TEXT,
  issuerUrl TEXT,
  clientId TEXT,
  clientSecret TEXT,
  attributeMap TEXT,
  workos_organization_id TEXT,
  workos_connection_id TEXT,
  workos_directory_id TEXT,
  scim_enabled INTEGER NOT NULL DEFAULT 0,
  scim_root_group_id TEXT,
  scim_group_mapping TEXT,
  isActive INTEGER NOT NULL DEFAULT 0,
  enforced INTEGER NOT NULL DEFAULT 0,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sso_configs_org ON sso_configs(orgId);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sso_configs_workos_org ON sso_configs(workos_organization_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sso_domains (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sso_domains_org ON sso_domains(org_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sso_directory_links (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  idp_id TEXT NOT NULL,
  workos_directory_user_id TEXT,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  deprovisioned_at INTEGER,
  deprovision_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_sso_dir_links_org_idp ON sso_directory_links(org_id, idp_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sso_dir_links_org_dir_user ON sso_directory_links(org_id, workos_directory_user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sso_dir_links_user ON sso_directory_links(user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS workos_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  workos_org_id TEXT,
  event_updated_at TEXT,
  processed_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_workos_webhook_events_org ON workos_webhook_events(workos_org_id, processed_at);
