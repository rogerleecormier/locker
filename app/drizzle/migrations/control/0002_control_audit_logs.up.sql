-- Control-Plane Migration 0002: Immutable Control-Plane Audit Logs
-- Records vault offboarding, cryptographic shred, and wipe certificate hashes
-- in CONTROL_DB so they outlive tenant D1 destruction.

CREATE TABLE IF NOT EXISTS control_audit_logs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  merkle_root TEXT,
  certificate_hash TEXT,
  metadata TEXT,
  ip_address TEXT,
  user_agent TEXT,
  timestamp INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_control_audit_logs_org_ts ON control_audit_logs(org_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_control_audit_logs_action_ts ON control_audit_logs(action, timestamp);
