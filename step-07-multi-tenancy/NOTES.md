https://learn-mcp-step-07.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 07 Notes

## What I built
- Copied step 06 into `step-07-multi-tenancy/` and reconfigured it as `learn-mcp-step-07` with its own resources: D1 `learn-mcp-step-07-auth` and KV `learn-mcp-step-07-settings`.
- `TENANCY.md`: the isolation-model comparison, the decision (shared schema + RLS for most, dedicated Neon database for enterprise), where company data is touched, the invitation limit, SSO notes and the test results.
- `src/tenant.ts`: resolves `{ orgId, userId, role, tier, databaseBinding, requestId }` once per request from the verified token + D1 (membership, role and tier re-read every call), plus `tenantKey()`, `tenantObjectName()`, `tenantEnvelope()` and `resolveTenantEnvelope()`.
- `src/db/router.ts`: maps a tenant's `database_binding` to the right Hyperdrive connection. Tool code only receives a connection string and an org id.
- `db/d1/0003_tenants.sql`: the tenants registry (`org_id`, `tier`, `database_binding`).
- `db/migrations/0007_company_settings.sql`: `sales.company_settings` with its own forced RLS policy and grants.
- Company tools: `list_my_companies`, `get_company_settings`, `update_company_settings` (admin), `invite_member` (admin), `remove_member` (admin).
- `company://settings` resource: fixed URI, resolved through the tenant context.
- `/accept-invitation` page: a signed-in user whose verified email matches accepts an invitation (no email is sent).
- `npm run migrate:all`: runs the migrations across the shared database and every dedicated tenant database listed in `TENANT_DATABASE_URLS`.

## Verified locally
Against real PostgreSQL (PGlite over its wire-protocol server, two databases):
- 42 tests pass and 2 integration cases are skipped (they need the real `app_connector` connection string).
- The cross-tenant suite passes: shared/dedicated routing, guessed order id, unfiltered query still blocked by RLS, and `company://settings` vs a guessed company URI.
- The unit suites pass: tenant helpers, removed member, demoted admin, no company/user id in any tool input, KV key isolation.

The Neon branches, Hyperdrive configs and deployment are still pending (they are the commands below).

## How to run (PowerShell)

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-07-multi-tenancy"

# 1. Neon: a step-07 branch from step-06, plus a dedicated database for an
#    enterprise company (a new project or a branch of its own).
neonctl branches create --project-id <PROJECT_ID> --name step-07 --parent step-06
neonctl connection-string step-07 --project-id <PROJECT_ID>
neonctl projects create --name stockroom-enterprise   # dedicated tier
neonctl connection-string <ENTERPRISE_BRANCH> --project-id <ENTERPRISE_PROJECT_ID>

# 2. Local values (never commit .dev.vars)
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars
# DATABASE_URL                                        = shared OWNER string
# CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = shared app_connector string
# BETTER_AUTH_SECRET                                  = generate one (see below)
# BETTER_AUTH_URL                                     = http://localhost:8787
$b = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)

# 3. Apply migrations to the shared database, then to every tenant database
npm run migrate
$env:TENANT_DATABASE_URLS = '["<enterprise OWNER connection string>"]'
npm run migrate:all

# 4. In the Neon SQL editor, on each database, set the connector password:
# ALTER ROLE app_connector WITH PASSWORD '<the generated password>';

# 5. Hyperdrive configs (caching disabled), then paste the ids into wrangler.jsonc
npx wrangler hyperdrive create learn-mcp-step-07-shared --connection-string "<shared app_connector string>" --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-07-enterprise --connection-string "<enterprise app_connector string>" --caching-disabled

# 6. Deploy
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy

# 7. After signing in, mark a company as the enterprise tier (optional)
npx wrangler d1 execute learn-mcp-step-07-auth --remote --command "SELECT id, name, slug FROM organization;"
npx wrangler d1 execute learn-mcp-step-07-auth --remote --command "INSERT INTO tenants (org_id, tier, database_binding) VALUES ('<org-id>', 'enterprise', 'HYPERDRIVE_ENTERPRISE') ON CONFLICT (org_id) DO UPDATE SET tier = excluded.tier, database_binding = excluded.database_binding;"

# 8. Real-database test run
$env:TEST_DATABASE_URL = "<shared OWNER string>"
$env:TEST_CONNECTOR_DATABASE_URL = "<shared app_connector string>"
$env:TEST_DEDICATED_DATABASE_URL = "<enterprise OWNER string>"
npm test
```

## Confirming which database a company reached
Run `npx wrangler tail` while calling a tool. Each request logs one line:

```text
[db] tenant=<orgId> tier=shared binding=HYPERDRIVE
[db] tenant=<orgId> tier=enterprise binding=HYPERDRIVE_ENTERPRISE
```

No rows and no connection string are logged.

## Prompts to try (Claude / ChatGPT)
- "Use list_orders to show my latest 5 orders, then the next page with the cursor."
- "Use get_sales_summary grouped by month."
- "As a member, try to update the company currency to USD." (refused with a 403-style error)
- "As an admin, set the company currency to USD and the fiscal year start to July."
- "Invite teammate@example.com as a member, then give me the accept link."
- "Use list_my_companies and tell me how to work in another company."
- "Use list_orders with orderId `TENANCY-B-1`." (empty: it belongs to another company)
- "Reconnect as my other company, then list its orders." (the client's company picker, not a tool)

## Remaining checklist items (yours)
- [ ] Fork synced with the bootcamp repo
- [ ] All code pushed to your fork
- [ ] Hyperdrive configs created, ids pasted into `wrangler.jsonc`, deployed, and `/mcp` works
- [ ] Cross-tenant suite results on Neon filled into `TENANCY.md`
- [ ] Works in claude.ai/Claude Desktop and ChatGPT
- [ ] Screenshots `claude.png` and `chatgpt.png` - none in this folder yet
- [ ] Tag `step-07-done` pushed
- [ ] Submission form filled for this step

## Reflection
- [Reflection line 1 - fill in your own takeaway]
- [Reflection line 2 - what was hard and how you got past it]
- [Reflection line 3 - what you will learn next on your own]
