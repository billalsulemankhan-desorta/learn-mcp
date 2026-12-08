-- 0006_row_level_security.sql
-- Enable and FORCE row-level security on every business table, with one policy
-- for ALL roles, not only the connector role.
--
--   USING (...)      -> which rows a SELECT/UPDATE/DELETE may see
--   WITH CHECK (...) -> which rows an INSERT/UPDATE may write
--
-- Both compare org_id with the transaction-local company. When no company is
-- set, current_setting('app.tenant_id', true) returns NULL, the comparison is
-- NULL, and nothing passes: the policy fails closed.
--
-- FORCE applies the policy to the table owner too, so the seed and migration
-- scripts must set the company the same way tools do.

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname IN ('sales', 'staging')
    ORDER BY schemaname, tablename
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', t.schemaname, t.tablename);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', t.schemaname, t.tablename);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I FOR ALL
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      t.schemaname,
      t.tablename
    );
  END LOOP;
END
$$;
