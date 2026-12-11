-- 0003_tenants.sql
-- The tenant registry: which isolation tier each company is on and which
-- Hyperdrive binding holds its business data. Kept beside the auth tables
-- because it is tenant identity, not a company's business rows.
--
-- tier            'shared'     -> shared Neon database, row-level security
--                 'enterprise' -> the company's own Neon database
-- database_binding names the Worker binding the tenant router should use.

create table if not exists "tenants" (
  "org_id" text not null primary key,
  "tier" text not null default 'shared' check ("tier" in ('shared', 'enterprise')),
  "database_binding" text not null default 'HYPERDRIVE',
  "createdAt" date not null default (datetime('now')),
  "updatedAt" date not null default (datetime('now'))
);

create index if not exists "tenants_tier_idx" on "tenants" ("tier");
