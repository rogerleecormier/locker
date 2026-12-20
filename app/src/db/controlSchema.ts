import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ── Control-Plane Drizzle Schema (CONTROL_DB) ────────────────────────────────
// Houses global identity, Better Auth sessions, OAuth 2.1 tokens, org topology,
// billing/quotas, SSO configuration, and the Tenant D1 Shard Registry.

export const users = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("emailVerified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  writePasscodeHash: text("writePasscodeHash"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
});

export const sessions = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  revokedAt: integer("revokedAt", { mode: "timestamp_ms" }),
});

export const accounts = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: integer("accessTokenExpiresAt", { mode: "timestamp_ms" }),
  refreshTokenExpiresAt: integer("refreshTokenExpiresAt", { mode: "timestamp_ms" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
});

export const verifications = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }),
});

export const totpSecrets = sqliteTable("totp_secrets", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  verified: integer("verified", { mode: "boolean" }).notNull().default(false),
  backupCodes: text("backupCodes").notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  verifiedAt: integer("verifiedAt", { mode: "timestamp_ms" }),
});

export const apiTokens = sqliteTable("api_tokens", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("tokenHash").notNull().unique(),
  tokenPrefix: text("token_prefix"),
  permissions: integer("permissions").notNull().default(3),
  scopeType: text("scopeType", { enum: ["personal", "organization", "team"] }).notNull().default("personal"),
  scopeId: text("scopeId"),
  scopes: text("scopes"),
  tokenType: text("tokenType", { enum: ["human", "agent"] }).notNull().default("human"),
  agentPolicy: text("agentPolicy"),
  createdAt: integer("createdAt").notNull(),
  expiresAt: integer("expiresAt"),
  lastUsedAt: integer("lastUsedAt"),
}, (t) => [
  index("idx_api_tokens_prefix").on(t.tokenPrefix),
]);

// ── better-auth jwt & oauth-provider ──────────────────────────────────────────

export const jwks = sqliteTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("publicKey").notNull(),
  privateKey: text("privateKey").notNull(),
  alg: text("alg"),
  crv: text("crv"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }),
});

export const oauthClientAssertions = sqliteTable("oauthClientAssertion", {
  id: text("id").primaryKey(),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
});

export const oauthClients = sqliteTable("oauthClient", {
  id: text("id").primaryKey(),
  clientId: text("clientId").notNull().unique(),
  clientSecret: text("clientSecret"),
  clientDiscoveryId: text("clientDiscoveryId"),
  name: text("name"),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  skipConsent: integer("skipConsent", { mode: "boolean" }),
  redirectUris: text("redirectUris").notNull(),
  scopes: text("scopes"),
  clientCredentialsScopes: text("clientCredentialsScopes"),
  public: integer("public", { mode: "boolean" }),
  type: text("type"),
  requirePKCE: integer("requirePKCE", { mode: "boolean" }),
  dpopBoundAccessTokens: integer("dpopBoundAccessTokens", { mode: "boolean" }).default(false),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("referenceId"),
  metadata: text("metadata"),
  icon: text("icon"),
  uri: text("uri"),
  tos: text("tos"),
  policy: text("policy"),
  softwareId: text("softwareId"),
  softwareVersion: text("softwareVersion"),
  softwareStatement: text("softwareStatement"),
  tokenEndpointAuthMethod: text("tokenEndpointAuthMethod"),
  applicationType: text("applicationType"),
  jwks: text("jwks"),
  jwksUri: text("jwksUri"),
  grantTypes: text("grantTypes"),
  responseTypes: text("responseTypes"),
  contacts: text("contacts"),
  postLogoutRedirectUris: text("postLogoutRedirectUris"),
  backchannelLogoutUri: text("backchannelLogoutUri"),
  backchannelLogoutSessionRequired: integer("backchannelLogoutSessionRequired", { mode: "boolean" }),
  enableEndSession: integer("enableEndSession", { mode: "boolean" }),
  subjectType: text("subjectType"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }),
});

export const oauthResources = sqliteTable("oauthResource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("accessTokenTtl"),
  refreshTokenTtl: integer("refreshTokenTtl"),
  signingAlgorithm: text("signingAlgorithm"),
  signingKeyId: text("signingKeyId"),
  allowedScopes: text("allowedScopes"),
  customClaims: text("customClaims"),
  dpopBoundAccessTokensRequired: integer("dpopBoundAccessTokensRequired", { mode: "boolean" }).default(false),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }),
  policyVersion: integer("policyVersion").default(1),
  metadata: text("metadata"),
});

export const oauthClientResources = sqliteTable("oauthClientResource", {
  id: text("id").primaryKey(),
  clientId: text("clientId").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  resourceId: text("resourceId").notNull().references(() => oauthResources.identifier, { onDelete: "cascade" }),
  metadata: text("metadata"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
}, (t) => [
  uniqueIndex("idx_oauth_client_resource_pair").on(t.clientId, t.resourceId),
]);

export const oauthAccessTokensV2 = sqliteTable("oauthAccessTokenV2", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  clientId: text("clientId").notNull(),
  sessionId: text("sessionId"),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("referenceId"),
  authorizationCodeId: text("authorizationCodeId"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requestedUserInfoClaims"),
  refreshId: text("refreshId"),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  revoked: integer("revoked", { mode: "timestamp_ms" }),
  confirmation: text("confirmation"),
  scopes: text("scopes").notNull(),
});

export const oauthRefreshTokens = sqliteTable("oauthRefreshToken", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  clientId: text("clientId").notNull(),
  sessionId: text("sessionId"),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("referenceId"),
  authorizationCodeId: text("authorizationCodeId"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requestedUserInfoClaims"),
  expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  revoked: integer("revoked", { mode: "timestamp_ms" }),
  rotatedAt: integer("rotatedAt", { mode: "timestamp_ms" }),
  rotationReplayResponse: text("rotationReplayResponse"),
  rotationReplayExpiresAt: integer("rotationReplayExpiresAt", { mode: "timestamp_ms" }),
  authTime: integer("authTime", { mode: "timestamp_ms" }),
  confirmation: text("confirmation"),
  scopes: text("scopes").notNull(),
});

export const oauthConsentsV2 = sqliteTable("oauthConsentV2", {
  id: text("id").primaryKey(),
  clientId: text("clientId").notNull(),
  userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("referenceId"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requestedUserInfoClaims"),
  scopes: text("scopes").notNull(),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }),
});

// ── Multi-tenancy layer (organizations & teams) ──────────────────────────────

export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  plan: text("plan", { enum: ["sandbox", "team", "team_comp", "scale", "enterprise", "free", "business", "business_comp"] }).notNull().default("sandbox"),
  settings: text("settings").notNull().default("{}"),
  billingCustomerId: text("billingCustomerId"),
  billingSubscriptionId: text("billingSubscriptionId"),
  planActivatedAt: integer("planActivatedAt"),
  planExpiresAt: integer("planExpiresAt"),
  memoryVersionRetentionDays: integer("memoryVersionRetentionDays").notNull().default(365),
  memoryVersionRetentionCount: integer("memoryVersionRetentionCount").notNull().default(50),
  createdAt: integer("createdAt").notNull(),
});

export const organizationMembers = sqliteTable("organization_members", {
  orgId: text("orgId").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["owner", "admin", "member"] }).notNull().default("member"),
  joinedAt: integer("joinedAt").notNull(),
});

export const teams = sqliteTable("teams", {
  id: text("id").primaryKey(),
  orgId: text("orgId").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: integer("createdAt").notNull(),
});

export const teamMembers = sqliteTable("team_members", {
  teamId: text("teamId").notNull().references(() => teams.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("member"),
});

export const invitations = sqliteTable("invitations", {
  id: text("id").primaryKey(),
  orgId: text("orgId").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role", { enum: ["admin", "member"] }).notNull().default("member"),
  invitedBy: text("invitedBy").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: integer("expiresAt").notNull(),
  createdAt: integer("createdAt").notNull(),
});

export const ssoConfigs = sqliteTable("sso_configs", {
  id: text("id").primaryKey(),
  orgId: text("orgId").notNull().unique().references(() => organizations.id, { onDelete: "cascade" }),
  provider: text("provider", { enum: ["saml", "oidc", "workos"] }).notNull(),
  idpEntityId: text("idpEntityId"),
  idpSsoUrl: text("idpSsoUrl"),
  idpCert: text("idpCert"),
  spEntityId: text("spEntityId"),
  issuerUrl: text("issuerUrl"),
  clientId: text("clientId"),
  clientSecret: text("clientSecret"),
  attributeMap: text("attributeMap"),
  workosOrganizationId: text("workos_organization_id"),
  workosConnectionId: text("workos_connection_id"),
  workosDirectoryId: text("workos_directory_id"),
  scimEnabled: integer("scim_enabled", { mode: "boolean" }).notNull().default(false),
  scimRootGroupId: text("scim_root_group_id"),
  scimGroupMapping: text("scim_group_mapping"),
  isActive: integer("isActive", { mode: "boolean" }).notNull().default(false),
  enforced: integer("enforced", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("createdAt").notNull(),
  updatedAt: integer("updatedAt").notNull(),
}, (t) => [
  index("idx_sso_configs_org").on(t.orgId),
  index("idx_sso_configs_workos_org").on(t.workosOrganizationId),
]);

export const ssoDomains = sqliteTable("sso_domains", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  domain: text("domain").notNull().unique(),
  verified: integer("verified", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_sso_domains_org").on(t.orgId),
]);

export const ssoDirectoryLinks = sqliteTable("sso_directory_links", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  idpId: text("idp_id").notNull(),
  workosDirectoryUserId: text("workos_directory_user_id"),
  email: text("email").notNull(),
  status: text("status", { enum: ["active", "inactive"] }).notNull().default("active"),
  deprovisionedAt: integer("deprovisioned_at"),
  deprovisionReason: text("deprovision_reason"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  uniqueIndex("idx_sso_dir_links_org_idp").on(t.orgId, t.idpId),
  index("idx_sso_dir_links_org_dir_user").on(t.orgId, t.workosDirectoryUserId),
  index("idx_sso_dir_links_user").on(t.userId),
]);

export const workosWebhookEvents = sqliteTable("workos_webhook_events", {
  id: text("id").primaryKey(),
  eventType: text("event_type").notNull(),
  workosOrgId: text("workos_org_id"),
  eventUpdatedAt: text("event_updated_at"),
  processedAt: integer("processed_at").notNull(),
}, (t) => [
  index("idx_workos_webhook_events_org").on(t.workosOrgId, t.processedAt),
]);

export const projectAliases = sqliteTable("project_aliases", {
  id: text("id").primaryKey(),
  projectKey: text("project_key").notNull(),
  aliasType: text("alias_type", { enum: ["path", "git_remote", "uri", "slug"] }).notNull(),
  aliasValue: text("alias_value").notNull(),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_project_aliases_value").on(t.aliasValue),
  index("idx_project_aliases_project_key").on(t.projectKey),
]);

// ── Billing, Quotas, Rate Limiting & Global Config ───────────────────────────

export const tokenUsages = sqliteTable("token_usages", {
  id: text("id").primaryKey(),
  tokenId: text("tokenId").notNull(),
  date: text("date").notNull(),
  recallCount: integer("recallCount").notNull().default(0),
  commitCount: integer("commitCount").notNull().default(0),
  tokensConsumed: integer("tokensConsumed").notNull().default(0),
});

export const orgQuotas = sqliteTable("org_quotas", {
  orgId: text("orgId").primaryKey().references(() => organizations.id, { onDelete: "cascade" }),
  plan: text("plan", { enum: ["sandbox", "team", "team_comp", "scale", "enterprise", "free", "business", "business_comp"] }).notNull().default("sandbox"),
  monthlyMemories: integer("monthlyMemories").notNull().default(100),
  monthlyRecalls: integer("monthlyRecalls").notNull().default(1000),
  monthlyCommits: integer("monthlyCommits").notNull().default(500),
});

export const userPlans = sqliteTable("user_plans", {
  userId: text("userId").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  plan: text("plan", { enum: ["sandbox", "team", "team_comp", "scale", "enterprise", "free", "business", "business_comp"] }).notNull().default("sandbox"),
  billingCustomerId: text("billingCustomerId"),
  billingSubscriptionId: text("billingSubscriptionId"),
  planActivatedAt: integer("planActivatedAt"),
  planExpiresAt: integer("planExpiresAt"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
});

export const planEvents = sqliteTable("plan_events", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  fromPlan: text("fromPlan").notNull().default("free"),
  toPlan: text("toPlan").notNull(),
  reason: text("reason"),
  metadata: text("metadata"),
  timestamp: integer("timestamp").notNull(),
});

export const waitlist = sqliteTable("waitlist", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  plan: text("plan").notNull().default("business"),
  notes: text("notes"),
  createdAt: integer("createdAt").notNull(),
});

export const rateLimitCounters = sqliteTable("rate_limit_counters", {
  key: text("key").notNull(),
  count: integer("count").notNull().default(1),
  minuteStart: integer("minuteStart").notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.key, t.minuteStart] }),
}));

export const featureOverrides = sqliteTable("feature_overrides", {
  id: text("id").primaryKey(),
  userId: text("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  planId: text("planId", { enum: ["sandbox", "team", "team_comp", "scale", "enterprise", "free", "business", "business_comp"] }).notNull(),
  reason: text("reason"),
  grantedBy: text("grantedBy").notNull().references(() => users.id, { onDelete: "restrict" }),
  grantedAt: integer("grantedAt").notNull(),
  expiresAt: integer("expiresAt"),
  createdAt: integer("createdAt").notNull(),
});

export const billingEvents = sqliteTable("billing_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: integer("processedAt").notNull(),
});

export const memoryTemplates = sqliteTable("memory_templates", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  category: text("category", { enum: ["configs", "compliance", "project_management", "product_management", "devops", "devsecops", "cicd"] }).notNull().default("configs"),
  configPayload: text("config_payload").notNull(),
  params: text("params"),
  variables: text("variables"),
  systemProperties: text("system_properties"),
  workflowCategory: text("workflow_category", { enum: ["configs", "compliance", "project_management", "product_management", "devops", "devsecops", "cicd"] }),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at"),
});

export const systemSettings = sqliteTable("system_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
});

export const webhookEvents = sqliteTable("webhook_events", {
  id: text("id").primaryKey(),
  source: text("source", { enum: ["github", "linear"] }).notNull(),
  eventType: text("event_type", { enum: ["pr.merged", "ticket.done"] }).notNull(),
  externalId: text("external_id").notNull(),
  projectKey: text("project_key"),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  memoryId: text("memory_id"),
  encryptedSummary: text("encrypted_summary").notNull(),
  rawTitle: text("raw_title"),
  processedAt: integer("processed_at").notNull(),
});

// ── Tenant D1 Shard Registry & Warm Pool (Control-Plane) ─────────────────────

export const d1ShardWorkers = sqliteTable("d1_shard_workers", {
  shardWorkerId: text("shard_worker_id").primaryKey(), // e.g. "d1-shard-01"
  serviceBinding: text("service_binding").notNull().unique(), // e.g. "D1_SHARD_01"
  activeBindingsCount: integer("active_bindings_count").notNull().default(0),
  maxBindings: integer("max_bindings").notNull().default(4000),
  status: text("status", { enum: ["active", "draining", "full"] }).notNull().default("active"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const tenantDatabases = sqliteTable("tenant_databases", {
  tenantId: text("tenant_id").primaryKey(), // "org:<uuid>" or "usr:<uuid>"
  databaseId: text("database_id").notNull().unique(), // Cloudflare D1 UUID
  databaseName: text("database_name").notNull(),
  shardWorkerId: text("shard_worker_id").notNull().references(() => d1ShardWorkers.shardWorkerId),
  bindingName: text("binding_name").notNull(), // e.g. "T_0001"
  schemaVersion: integer("schema_version").notNull().default(1),
  sizeBytes: integer("size_bytes").notNull().default(0),
  status: text("status", { enum: ["active", "provisioning", "suspended", "archived"] }).notNull().default("active"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [
  index("idx_tenant_databases_shard_binding").on(t.shardWorkerId, t.bindingName),
  index("idx_tenant_databases_status").on(t.status),
]);

export const d1WarmPool = sqliteTable("d1_warm_pool", {
  databaseId: text("database_id").primaryKey(),
  databaseName: text("database_name").notNull(),
  shardWorkerId: text("shard_worker_id").notNull().references(() => d1ShardWorkers.shardWorkerId),
  bindingName: text("binding_name").notNull(),
  schemaVersion: integer("schema_version").notNull().default(1),
  createdAt: integer("created_at").notNull(),
}, (t) => [
  index("idx_d1_warm_pool_shard").on(t.shardWorkerId),
]);

export const controlAuditLogs = sqliteTable("control_audit_logs", {
  id: text("id").primaryKey(),
  orgId: text("org_id").notNull(),
  tenantId: text("tenant_id").notNull(),
  actorUserId: text("actor_user_id").notNull(),
  action: text("action").notNull(),
  merkleRoot: text("merkle_root"),
  certificateHash: text("certificate_hash"),
  metadata: text("metadata"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  timestamp: integer("timestamp").notNull(),
}, (t) => [
  index("idx_control_audit_logs_org_ts").on(t.orgId, t.timestamp),
  index("idx_control_audit_logs_action_ts").on(t.action, t.timestamp),
]);

// ── Control-Plane Types & Constants ──────────────────────────────────────────

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type TotpSecret = typeof totpSecrets.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type Team = typeof teams.$inferSelect;
export type TeamMember = typeof teamMembers.$inferSelect;
export type TokenUsage = typeof tokenUsages.$inferSelect;
export type OrgQuota = typeof orgQuotas.$inferSelect;
export type UserPlan = typeof userPlans.$inferSelect;
export type PlanEvent = typeof planEvents.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type FeatureOverride = typeof featureOverrides.$inferSelect;
export type MemoryTemplate = typeof memoryTemplates.$inferSelect;
export type ProjectAlias = typeof projectAliases.$inferSelect;
export type NewProjectAlias = typeof projectAliases.$inferInsert;
export type SystemSetting = typeof systemSettings.$inferSelect;
export type WebhookEvent = typeof webhookEvents.$inferSelect;
export type NewWebhookEvent = typeof webhookEvents.$inferInsert;
export type SsoConfig = typeof ssoConfigs.$inferSelect;
export type NewSsoConfig = typeof ssoConfigs.$inferInsert;
export type SsoDomain = typeof ssoDomains.$inferSelect;
export type NewSsoDomain = typeof ssoDomains.$inferInsert;
export type SsoDirectoryLink = typeof ssoDirectoryLinks.$inferSelect;
export type NewSsoDirectoryLink = typeof ssoDirectoryLinks.$inferInsert;
export type WorkosWebhookEvent = typeof workosWebhookEvents.$inferSelect;
export type NewWorkosWebhookEvent = typeof workosWebhookEvents.$inferInsert;
export type D1ShardWorker = typeof d1ShardWorkers.$inferSelect;
export type TenantDatabase = typeof tenantDatabases.$inferSelect;
export type NewTenantDatabase = typeof tenantDatabases.$inferInsert;
export type D1WarmPoolEntry = typeof d1WarmPool.$inferSelect;

export const MCP_PERM_RECALL = 1 << 0;
export const MCP_PERM_COMMIT = 1 << 1;
export const MCP_PERM_UPDATE = 1 << 2;
export const MCP_PERM_DELETE = 1 << 3;

export type MemoryCategory = "rules" | "projects" | "references" | "configs";

export type AgentPolicy = {
  agentContext: string;
  allowedCategories: MemoryCategory[];
  deniedCategories: MemoryCategory[];
  allowedTags: string[];
  deniedTags: string[];
  allowCredentials: boolean;
};

export const ABAC_SENSITIVE_CATEGORIES: MemoryCategory[] = ["configs"];
export const ABAC_DEFAULT_ALLOW: MemoryCategory[] = ["rules", "projects", "references"];
export const JIT_PROTECTED_TAG = "#confidential";

export interface ConfigPayload {
  systemPrompt?: string;
  techStack?: Record<string, string>;
  codeStyle?: Record<string, string>;
  ruleInclusions?: string[];
  tags?: string;
  bannedProviders?: string[];
  params?: Record<string, string>;
  variables?: Array<{ key: string; description: string; default: string }>;
  systemProperties?: Record<string, string>;
}
