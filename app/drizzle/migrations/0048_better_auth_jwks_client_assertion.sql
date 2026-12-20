-- Migration: Better Auth 1.7.x jwks (alg, crv) & oauthClientAssertion table

ALTER TABLE jwks ADD COLUMN alg TEXT;
ALTER TABLE jwks ADD COLUMN crv TEXT;

CREATE TABLE IF NOT EXISTS oauthClientAssertion (
  id TEXT PRIMARY KEY NOT NULL,
  expiresAt INTEGER NOT NULL
);
