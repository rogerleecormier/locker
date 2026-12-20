-- Migration: Better Auth 1.7.x OAuth 2.1 / MCP / CIMD / DPoP schema updates
--
-- Aligns control-plane OAuth tables with @better-auth/oauth-provider 1.7.30,
-- @better-auth/mcp 1.7.30, and @better-auth/cimd 1.7.30:
--   - oauthClient: CIMD discovery link, DPoP binding, backchannel logout, client JWKS
--   - oauthResource & oauthClientResource: RFC 8707 protected resource policies
--   - oauthAccessTokenV2 / oauthRefreshToken / oauthConsentV2: resource indicators,
--     DPoP confirmation (cnf), rotation replay window, and revocation tracking.

ALTER TABLE oauthClient ADD COLUMN clientDiscoveryId TEXT;
ALTER TABLE oauthClient ADD COLUMN clientCredentialsScopes TEXT;
ALTER TABLE oauthClient ADD COLUMN dpopBoundAccessTokens INTEGER DEFAULT 0;
ALTER TABLE oauthClient ADD COLUMN applicationType TEXT;
ALTER TABLE oauthClient ADD COLUMN jwks TEXT;
ALTER TABLE oauthClient ADD COLUMN jwksUri TEXT;
ALTER TABLE oauthClient ADD COLUMN backchannelLogoutUri TEXT;
ALTER TABLE oauthClient ADD COLUMN backchannelLogoutSessionRequired INTEGER;

CREATE TABLE IF NOT EXISTS oauthResource (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  accessTokenTtl INTEGER,
  refreshTokenTtl INTEGER,
  signingAlgorithm TEXT,
  signingKeyId TEXT,
  allowedScopes TEXT,
  customClaims TEXT,
  dpopBoundAccessTokensRequired INTEGER DEFAULT 0,
  disabled INTEGER DEFAULT 0,
  createdAt INTEGER,
  updatedAt INTEGER,
  policyVersion INTEGER DEFAULT 1,
  metadata TEXT
);

CREATE TABLE IF NOT EXISTS oauthClientResource (
  id TEXT PRIMARY KEY NOT NULL,
  clientId TEXT NOT NULL REFERENCES oauthClient(clientId) ON DELETE CASCADE,
  resourceId TEXT NOT NULL REFERENCES oauthResource(identifier) ON DELETE CASCADE,
  metadata TEXT,
  createdAt INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_client_resource_pair
  ON oauthClientResource(clientId, resourceId);

ALTER TABLE oauthAccessTokenV2 ADD COLUMN authorizationCodeId TEXT;
ALTER TABLE oauthAccessTokenV2 ADD COLUMN resources TEXT;
ALTER TABLE oauthAccessTokenV2 ADD COLUMN requestedUserInfoClaims TEXT;
ALTER TABLE oauthAccessTokenV2 ADD COLUMN revoked INTEGER;
ALTER TABLE oauthAccessTokenV2 ADD COLUMN confirmation TEXT;

ALTER TABLE oauthRefreshToken ADD COLUMN authorizationCodeId TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN resources TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN requestedUserInfoClaims TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN rotatedAt INTEGER;
ALTER TABLE oauthRefreshToken ADD COLUMN rotationReplayResponse TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN rotationReplayExpiresAt INTEGER;
ALTER TABLE oauthRefreshToken ADD COLUMN confirmation TEXT;

ALTER TABLE oauthConsentV2 ADD COLUMN resources TEXT;
ALTER TABLE oauthConsentV2 ADD COLUMN requestedUserInfoClaims TEXT;
