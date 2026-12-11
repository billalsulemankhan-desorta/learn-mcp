-- 0011_reports.sql
-- Year-end sales reports: one row per Workflow run, owned by a company.
-- The report is written and read inside tenant transactions, under forced RLS.

CREATE TABLE IF NOT EXISTS sales.reports (
  org_id      text NOT NULL,
  report_id   text NOT NULL,
  created_by  text NOT NULL,
  year        integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  status      text NOT NULL DEFAULT 'running'
              CHECK (status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed')),
  summary     jsonb,
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, report_id)
);

ALTER TABLE sales.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.reports FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.reports;
CREATE POLICY tenant_isolation ON sales.reports FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.reports TO app_connector;
