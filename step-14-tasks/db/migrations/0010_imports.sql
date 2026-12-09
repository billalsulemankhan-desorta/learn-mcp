-- 0010_imports.sql
-- Background import bookkeeping: one row per import, one row per CSV line.
-- The (org_id, import_id, row_number) key is what makes a retried queue
-- message idempotent: a row is processed at most once.

CREATE TABLE IF NOT EXISTS sales.imports (
  org_id      text NOT NULL,
  import_id   text NOT NULL,
  created_by  text NOT NULL,
  status      text NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'running', 'completed', 'refused')),
  total_rows  integer NOT NULL CHECK (total_rows >= 0),
  done_rows   integer NOT NULL DEFAULT 0 CHECK (done_rows >= 0),
  failed_rows integer NOT NULL DEFAULT 0 CHECK (failed_rows >= 0),
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id)
);

CREATE TABLE IF NOT EXISTS sales.import_rows (
  org_id     text NOT NULL,
  import_id  text NOT NULL,
  row_number integer NOT NULL CHECK (row_number > 0),
  status     text NOT NULL CHECK (status IN ('done', 'failed')),
  order_id   text,
  reason     text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, import_id, row_number),
  FOREIGN KEY (org_id, import_id) REFERENCES sales.imports (org_id, import_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_import_rows_failed
  ON sales.import_rows (org_id, import_id, status);

ALTER TABLE sales.imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.imports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.imports;
CREATE POLICY tenant_isolation ON sales.imports FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.import_rows FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.import_rows;
CREATE POLICY tenant_isolation ON sales.import_rows FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.imports, sales.import_rows TO app_connector;
