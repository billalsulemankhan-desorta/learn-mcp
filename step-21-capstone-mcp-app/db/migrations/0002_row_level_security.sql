-- 0002_row_level_security.sql
-- The least-privilege connector role and forced row-level security.
--
-- The role is created HERE, in SQL, not in the Neon console: a role made there
-- joins neon_superuser and gets BYPASSRLS, which would skip every policy.
-- app_connector can read and write business rows but never change the schema.
--
-- FORCE applies the policy to the table owner too, so the seed and migration
-- scripts must set the company the same way tools do (set_config in a
-- transaction).

DO $$
DECLARE
  role_state record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
    BEGIN
      CREATE ROLE app_connector LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE EXCEPTION
        'Cannot create app_connector: this database role lacks CREATEROLE. Ask a Neon organization admin to grant it, then run the migrations again.';
    END;
  END IF;

  SELECT rolbypassrls, rolsuper, rolcreatedb, rolcreaterole, rolinherit
    INTO role_state
    FROM pg_roles
   WHERE rolname = 'app_connector';

  IF role_state.rolbypassrls OR role_state.rolsuper OR role_state.rolcreatedb
     OR role_state.rolcreaterole OR role_state.rolinherit THEN
    BEGIN
      ALTER ROLE app_connector NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE EXCEPTION
        'app_connector has unsafe attributes (BYPASSRLS, superuser or similar) and this database role cannot alter it. Drop it and recreate it as a plain LOGIN role, then run the migrations again.';
    END;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA inventory TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO app_connector;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA inventory TO app_connector;
REVOKE CREATE ON SCHEMA inventory FROM app_connector;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM app_connector;

-- Row-level security does not apply to TRUNCATE, so remove that right from the
-- connector and from the owner role (a DO block because the owner's name is
-- only known at run time).
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA inventory FROM app_connector;
DO $$
BEGIN
  EXECUTE format('REVOKE TRUNCATE ON ALL TABLES IN SCHEMA inventory FROM %I', current_user);
END
$$;

-- One policy per table, for ALL roles:
--   USING (...)      -> which rows a SELECT/UPDATE/DELETE may see
--   WITH CHECK (...) -> which rows an INSERT/UPDATE may write
-- Both compare org_id with the transaction-local company. With no company set,
-- current_setting returns NULL, the comparison is NULL, and nothing passes:
-- the policy fails closed.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'inventory'
    ORDER BY tablename
  LOOP
    EXECUTE format('ALTER TABLE inventory.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('ALTER TABLE inventory.%I FORCE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON inventory.%I', t.tablename);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON inventory.%I FOR ALL
         USING (org_id = current_setting(''app.tenant_id'', true))
         WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
      t.tablename
    );
  END LOOP;
END
$$;
