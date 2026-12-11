-- 0012_events.sql
-- Transactional outbox for business events (order.created, sales.threshold_reached).
-- A row is written in the same transaction as the change that caused it, then a
-- queue consumer delivers it to subscribers. Forced RLS keeps it tenant-scoped.

CREATE TABLE IF NOT EXISTS sales.event_outbox (
  org_id       text NOT NULL,
  event_id     uuid NOT NULL,
  event_type   text NOT NULL CHECK (event_type IN ('order.created', 'sales.threshold_reached')),
  -- Natural key of the fact: one event per order, one threshold event per month.
  dedupe_key   text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, event_id),
  UNIQUE (org_id, event_type, dedupe_key)
);

-- The sweep reads only unpublished rows, in order.
CREATE INDEX IF NOT EXISTS event_outbox_unpublished_idx
  ON sales.event_outbox (org_id, created_at)
  WHERE published_at IS NULL;

ALTER TABLE sales.event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.event_outbox FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.event_outbox;
CREATE POLICY tenant_isolation ON sales.event_outbox FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.event_outbox TO app_connector;
