# Tenancy decision record

This is the isolation-model comparison and decision for Stockroom Inventory,
plus where the tenant context reaches in this server and the cross-tenant test
results.

## The three isolation models

| | Shared schema + RLS | Schema per tenant | Database (or project) per tenant |
| --- | --- | --- | --- |
| **Isolation** | Good: every row carries `org_id`, and policies (forced for all roles) filter it. A missing `WHERE` is still blocked. One database credential sees every tenant's tables, so a policy bug is the risk. | Good: each tenant has its own tables, and a search path decides which. One connection can still switch schemas if it can set the search path. | Strongest: separate credentials, connections, backup history and failure domain. A bug in one tenant's query cannot even name another tenant's tables. |
| **Cost** | Lowest: one database, one Hyperdrive config, one migration run. | Middle: one database, many schemas; metadata grows with tenants. | Highest: a Neon project/branch, compute, Hyperdrive config and migration target per enterprise tenant. |
| **Migrations** | One run for everyone (what `npm run migrate` does). | One run, looped over schemas. | Every tenant database must be migrated, in step, by `npm run migrate:all`. |
| **Noisy neighbours** | Real risk: one tenant's heavy query shares compute with everyone. Mitigated with per-user limits and, for the worst, moving to a dedicated tier. | Shared compute, so similar. | Solved: the big tenant's load is on its own compute. |
| **Backups / restore** | One backup restores everyone (or you restore everyone to fix one). Point-in-time restore is per database. | Same database, same trade-off. | Per tenant: restore only the company that needs it. |
| **Compliance** | Usually acceptable with RLS and audits; some enterprise contracts still demand physical separation. | Rarely demanded explicitly. | Easiest to satisfy when a customer says "our data must be in its own database". |

## Decision

**Shared schema with row-level security.**

- Most customers are small distributors and retailers. They share one Neon
  database through one Hyperdrive config; `FORCE ROW LEVEL SECURITY` plus a
  transaction-local `app.tenant_id` keeps their rows apart, and one migration
  run serves them all.
- A dedicated database is a documented option for a customer who requires it
  (the router would be the only new piece), but no client in this capstone has
  asked for it, so it is not built. That is one of the extras left out, with the
  reason in `NOTES.md`.
- The auth database (D1) holds tenant identity (organizations, members,
  invitations); business rows stay in Neon.

## Where company data is touched, and how each place gets the tenant

| Place | What it touches | How it gets the company |
| --- | --- | --- |
| MCP tools (inventory, purchasing, company tools) | Neon business rows | `TenantContext` resolved once per request from the verified token (`org_id` claim), membership and role re-read from D1; passed into every handler. No tool takes `org_id`/`user_id` as input. |
| MCP resources `company://settings` and the skills | Neon + KV + settings | Same `TenantContext`; the URI is fixed, so there is no company to edit in it. The skill source closes over the tenant, so a skill URI cannot name another company. |
| KV settings cache | `org:<orgId>:settings` | `tenantKey(ctx, "settings")`; the cache interface never accepts a raw key from a tool. |
| D1 auth | users, sessions, members, invitations | `resolveTenantContext` reads `member` for the token's org only. |
| Logs and errors | Messages only | Errors carry the caller's own company id and input, never another company's rows. |
| Background work (imports) | Queue messages | `TenantEnvelope { orgId, userId, requestId }`, re-checked with `resolveTenantEnvelope` before any write; the import record itself is read under RLS. |
| Durable Objects | PO draft, write limit | Named `org:<orgId>:user:<userId>` by `tenantObjectName`, never from tool input. |

## Roles

Better Auth's member roles stay as they are (`owner`, `admin`, `member`). The
inventory domain maps them once, in `src/tenant.ts`:

- **manager** = owner or admin
- **staff** = member

Every tool talks about manager and staff; the raw role stays in the token and
D1. Membership and role are re-read on every request, so removal or demotion
applies immediately.

## Invitations without email

`invite_member` creates the invitation through Better Auth's database adapter
(the organization plugin's HTTP endpoints expect a browser session, not the
connector's OAuth token), after checking the caller's manager role. **This
server sends no email.** The invitee accepts at `/accept-invitation?id=...` on a
signed-in page of this server, and only when the invitation is still pending and
not expired, their session's email matches the invitation, and their email is
verified. Treat invitation links as shareable only with the intended person.

## Cross-tenant test results

`test/` has these tenant checks:

- `tenancy/tenant-context.test.ts`: removed member's token refused, demoted admin is staff,
  token for another company refused, envelope re-check, role mapping, name helpers.
- `tenancy/tool-schemas.test.ts`: no tool input accepts a company or user id,
  every tool has a description and annotations, writers are not marked read-only,
  the settings resource URI is fixed.
- `tenancy/kv-isolation.test.ts`: company-scoped KV keys; a poisoned entry for
  company B is never returned for company A; clearing A leaves B.
- `tenancy/cross-tenant.integration.test.ts`: two companies over one database:
  a guessed PO id, a guessed stock listing, an unfiltered query still blocked
  by RLS, and `company://settings` vs a guessed company URI, plus a tool call
  through MCP.
- `tenant-isolation.integration.test.ts`: the full matrix: the connector cannot
  bypass RLS, no TRUNCATE, every business table shows company A only, a write
  for another company is refused, the stock view is a security-invoker view,
  and the tools return A's data only.

**Latest run in this environment:** the integration files are skipped without a
database (`DATABASE_URL` not set), so they are not counted as a pass. The unit
suites pass (see the final report). To run the database suites:

```powershell
$env:TEST_DATABASE_URL = "<shared owner string>"
$env:TEST_CONNECTOR_DATABASE_URL = "<shared app_connector string>"
npm test
```

Results on Neon: pending (fill in after the run).
