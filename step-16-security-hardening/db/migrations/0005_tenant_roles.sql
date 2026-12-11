-- 0005_tenant_roles.sql
-- Least-privilege connector role, a tenant column on the staging import, and
-- privilege tightening.
--
-- The role is created HERE, in SQL, not in the Neon console or API: a role made
-- there joins neon_superuser and gets BYPASSRLS, which would skip every
-- row-level security policy. app_connector is NOBYPASSRLS and can only read and
-- write business rows, never change the schema.
--
-- The owner role (the one this migration runs as) still runs migrations.

-- The flat import belongs to one company too, so row-level security can cover it.
ALTER TABLE staging.flat_sales ADD COLUMN IF NOT EXISTS org_id text NOT NULL DEFAULT 'demo';
ALTER TABLE staging.flat_sales DROP CONSTRAINT IF EXISTS flat_sales_pkey;
ALTER TABLE staging.flat_sales ADD PRIMARY KEY (org_id, row_id);

-- Create the role if it is missing, then normalize its attributes ONLY when
-- they are wrong. Neon's owner role is not a superuser and may not hold
-- CREATEROLE, so a blind ALTER ROLE fails with "permission denied to alter
-- role" even when the role is already correct (for example on a branch copied
-- from an earlier step). When attributes really are unsafe and cannot be
-- changed, the migration stops with a clear message instead of a raw error.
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
        'app_connector has unsafe attributes (BYPASSRLS, superuser or similar) and this database role cannot alter it. Drop it and recreate it with SQL as a plain LOGIN role without neon_superuser, then run the migrations again.';
    END;
  END IF;
END
$$;

-- Read and write business rows, but no schema changes.
GRANT USAGE ON SCHEMA sales, staging TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA sales TO app_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA staging TO app_connector;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA sales TO app_connector;
REVOKE CREATE ON SCHEMA sales, staging FROM app_connector;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM app_connector;

-- Row-level security does not apply to TRUNCATE, so remove that right from the
-- connector and from the owner role (a DO block because the owner's name is
-- only known at run time).
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales, staging FROM app_connector;
DO $$
BEGIN
  EXECUTE format('REVOKE TRUNCATE ON ALL TABLES IN SCHEMA sales, staging FROM %I', current_user);
END
$$;
