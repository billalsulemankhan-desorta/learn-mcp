-- 0007_company_settings.sql
-- Per-company settings, stored in Neon under row-level security.
--
-- 0006 applied RLS to the tables that existed then; a new table needs its own
-- ENABLE / FORCE / policy, or it would be the one unprotected table.

CREATE TABLE IF NOT EXISTS sales.company_settings (
  org_id                  text PRIMARY KEY,
  currency                text NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start_month integer NOT NULL DEFAULT 7 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  sales_threshold         numeric(12,2) NOT NULL DEFAULT 0 CHECK (sales_threshold >= 0),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sales.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON sales.company_settings;
CREATE POLICY tenant_isolation ON sales.company_settings FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_settings TO app_connector;
