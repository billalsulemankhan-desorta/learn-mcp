-- 0005_audit_log.sql
-- Who called which tool, when, and whether it worked. Never arguments, never
-- secrets, never full personal data: a short result code is enough to review.
-- Forced RLS keeps each company's log to itself.

CREATE TABLE IF NOT EXISTS inventory.audit_log (
  org_id      text NOT NULL,
  audit_id    uuid NOT NULL,
  user_id     text NOT NULL,
  tool        text NOT NULL,
  ok          boolean NOT NULL,
  reason      text,
  duration_ms integer NOT NULL CHECK (duration_ms >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, audit_id)
);

CREATE INDEX IF NOT EXISTS audit_log_recent_idx
  ON inventory.audit_log (org_id, created_at DESC);

ALTER TABLE inventory.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.audit_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON inventory.audit_log;
CREATE POLICY tenant_isolation ON inventory.audit_log FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON inventory.audit_log TO app_connector;
