-- 0003_company_settings.sql
-- Per-company configuration and the playbook the weekly-reorder-review skill
-- reads. Stored in Neon under the same forced row-level security as the
-- business rows, and cached in Workers KV under org:<orgId>:settings.

CREATE TABLE IF NOT EXISTS inventory.company_settings (
  org_id                  text PRIMARY KEY,
  currency                text NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start_month integer NOT NULL DEFAULT 7 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  -- A product within this percentage above its reorder point is still "watch".
  low_stock_buffer_pct    integer NOT NULL DEFAULT 0 CHECK (low_stock_buffer_pct BETWEEN 0 AND 100),
  -- Used when a supplier has no lead time of its own.
  default_lead_time_days  integer NOT NULL DEFAULT 7 CHECK (default_lead_time_days BETWEEN 0 AND 120),
  -- The per-company playbook: company-written text, quoted as data in the skill.
  reorder_rules           text NOT NULL DEFAULT '' CHECK (length(reorder_rules) <= 1000),
  approver_roles          text NOT NULL DEFAULT 'manager' CHECK (length(approver_roles) <= 200),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE inventory.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON inventory.company_settings;
CREATE POLICY tenant_isolation ON inventory.company_settings FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON inventory.company_settings TO app_connector;
