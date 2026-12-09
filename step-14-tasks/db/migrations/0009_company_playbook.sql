-- 0009_company_playbook.sql
-- The fields the per-company playbook skill is built from.
-- RLS is already enabled and forced on sales.company_settings (0007), and a
-- policy covers every column, so new columns inherit the same protection.

ALTER TABLE sales.company_settings
  ADD COLUMN IF NOT EXISTS sales_target numeric(12,2) NOT NULL DEFAULT 0
    CHECK (sales_target >= 0),
  ADD COLUMN IF NOT EXISTS product_terms text NOT NULL DEFAULT ''
    CHECK (length(product_terms) <= 500),
  ADD COLUMN IF NOT EXISTS signoff_steps text NOT NULL DEFAULT ''
    CHECK (length(signoff_steps) <= 500);
