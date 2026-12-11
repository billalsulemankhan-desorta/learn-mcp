# Tenancy decision record

This is the isolation-model comparison and decision for `learn-mcp-step-07`, plus where the
tenant context reaches in this server and the cross-tenant test results.

## The three isolation models

| | Shared schema + RLS | Schema per tenant | Database (or project) per tenant |
| --- | --- | --- | --- |
| **Isolation** | Good: every row carries `org_id`, and policies (forced for all roles) filter it. A missing `WHERE` is still blocked. One database credential sees every tenant's tables, so a policy bug is the risk. | Good: each tenant has its own tables, and a search path decides which. One connection can still switch schemas if it can set the search path. | Strongest: separate credentials, connections, backup history and failure domain. A bug in one tenant's query cannot even name another tenant's tables. |
| **Cost** | Lowest: one database, one Hyperdrive config, one migration run. | Middle: one database, many schemas; metadata grows with tenants. | Highest: a Neon project/branch, compute, Hyperdrive config and migration target per enterprise tenant. |
| **Migrations** | One run for everyone (what `npm run migrate:all` still does per database). | One run, looped over schemas. | Every tenant database must be migrated, in step, by `npm run migrate:all`. |
| **Noisy neighbours** | Real risk: one tenant's heavy query shares compute with everyone. Mitigated with per-company limits and, for the worst, moving to a dedicated tier. | Shared compute, so similar. | Solved: the big tenant's load is on its own compute. |
| **Backups / restore** | One backup restores everyone (or you restore everyone to fix one). Point-in-time restore is per database. | Same database, same trade-off. | Per tenant: restore only the company that needs it. |
| **Compliance** | Usually acceptable with RLS and audits; some enterprise contracts still demand physical separation. | Rarely demanded explicitly. | Easiest to satisfy when a customer says "our data must be in its own database". |

## Decision

**Shared schema with row-level security for most companies, and a dedicated Neon database for an
"enterprise" tier.**

- Most customers are small distributors. They share one Neon database through one Hyperdrive
  config; `FORCE ROW LEVEL SECURITY` plus a transaction-local `app.tenant_id` keeps their rows
  apart, and one migration run serves them all.
- A large retailer that insists on its own database and its own sign-in gets its own Neon
  database behind its own Hyperdrive config. The same numbered migrations run there, so the code
  is identical and only the routing differs.
- The `tenants` table (`org_id`, `tier`, `database_binding`) is the registry. It lives in D1 beside
  the auth tables because it is tenant identity, not a company's business rows; the request
  already reads D1 for membership and role, so routing costs no extra round trip.
- The router (`src/db/router.ts`) is the only place that maps a tenant to a database. Tools
  receive a connection string and an org id, never a tier, so no tool branches on tenancy.

## Where company data is touched, and how each place gets the tenant

| Place | What it touches | How it gets the company |
| --- | --- | --- |
| MCP tools (sales + company tools) | Neon business rows | `TenantContext` resolved once per request from the verified token (`org_id` claim), membership and role re-read from D1; passed into every handler. No tool takes `org_id`/`user_id` as input. |
| MCP resource `company://settings` | Neon + KV | Same `TenantContext`; the URI is fixed, so there is no company to edit in it. |
| Prompts | None registered in this step. | n/a |
| KV settings cache | `org:<orgId>:settings` | `tenantKey(ctx, "settings")`; the cache interface never accepts a raw key from a tool. |
| D1 auth/tenant registry | users, sessions, members, invitations, tenants | `resolveTenantContext` joins `member` and `tenants` for the token's org only. |
| Logs and errors | Messages only | Errors carry the caller's own company id and input, never another company's rows. The pg host is logged without credentials. |
| Billing (plans, usage) | `sales.company_plans`, `sales.checkout_sessions`, `sales.stripe_events`; the `CompanyUsage` Durable Object | Plan rows carry `org_id` under forced RLS; the webhook's pre-tenant lookup sets `app.checkout_session_id` / `app.stripe_subscription_id` only in `forBillingLookup` (src/db/tenant.ts) and its query returns only `org_id`; the usage object is named `org:<orgId>` by `tenantCompanyObjectName`. Billing always uses the shared database, even for an enterprise company, so one subscription has one row. |
| Background work (later steps) | Queue messages, Workflow params, tasks, events | `TenantEnvelope { orgId, userId, requestId }`, re-checked with `resolveTenantEnvelope` before any consequential action; billing for queued work is re-checked too (`checkQueuedWork`). |

## Invitations without email

`invite_member` creates the invitation through Better Auth's database adapter (the organization
plugin's HTTP endpoints expect a signed-in browser session, not the connector's OAuth token), after
checking the caller's admin role from the tenant context. **This server sends no email.** The
invitee accepts at `/accept-invitation?id=...` on a signed-in page of this server, and only when

- the invitation is still `pending` and not expired,
- their session's email matches the invitation email, and
- their email is verified.

That limit is deliberate: without an emailed secret, the invitation id plus a matching verified
session email is the whole proof. Treat invitation links as shareable only with the intended person.

## Per-company SSO (optional)

Step 4 added the SSO plugin so a user can sign in with an identity provider. This step would link
one company's OIDC provider to its organization (`organizationId` on the SSO provider), so staff
who sign in through it land in that company with the member role. It differs from step 4 in
*who owns the provider*: step 4 is a personal sign-in, step 7 is a company-managed one.

When someone belongs to two companies, the company must still be chosen: the token speaks for one
company, so the client's company picker (or reconnecting) decides, and the SSO provider only proves
identity. A company picker that works locally can loop once deployed if the provider redirects back
to the same authorize URL without a company - that is why the company comes from the signed token
and never from a query parameter.

This optional flow is not built here because it needs a real identity provider (Okta/Entra) to
test; the plugin and the organization link are the only pieces it would add.

## Cross-tenant test results

`test/tenancy/` has four files:

- `tenant-context.test.ts`: removed member's token refused, demoted admin is a member, switching
  to a company you don't belong to refused, envelope re-check, helpers.
- `tool-schemas.test.ts`: no tool input accepts a company or user id, every tool has a description
  and annotations, the settings resource URI is fixed.
- `kv-isolation.test.ts`: company-scoped KV keys; a poisoned entry for company B is never returned
  for company A; clearing A leaves B.
- `cross-tenant.integration.test.ts`: two companies (one shared, one dedicated when
  `TEST_DEDICATED_DATABASE_URL` is set): guessed order id, dedicated vs shared routing, an
  unfiltered query still blocked by RLS, and `company://settings` vs a guessed company URI.

**Latest run against real PostgreSQL** (two databases over a PGlite wire-protocol server, with the
dedicated database configured): **42 passed, 2 skipped**; the cross-tenant file alone: **6 passed**.
The two skipped cases are the tool-level matrix checks that need the real `app_connector`
connection string. Re-run on the Neon branches with:

```powershell
$env:TEST_DATABASE_URL = "<shared owner string>"
$env:TEST_CONNECTOR_DATABASE_URL = "<shared app_connector string>"
$env:TEST_DEDICATED_DATABASE_URL = "<enterprise owner string>"
npm test
```

Results on Neon: pending (fill in after the run).
