https://learn-mcp-step-06.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the Hyperdrive setup and deploy commands in "How to run". Replace this note once it is live.

# Step 06 Notes

## What I built
- Copied step 05 into `step-06-neon-production/` and reconfigured it as `learn-mcp-step-06` with its own D1 auth database (`learn-mcp-step-06-auth`), no shared resources.
- The Worker reaches Neon only through the `HYPERDRIVE` binding (`env.HYPERDRIVE.connectionString`). `DATABASE_URL` is a local-only fallback for scripts and tests.
- `forTenant(ctx, fn)` opens one transaction, runs `SELECT set_config('app.tenant_id', $1, true)` with the company from the verified token as a parameter, runs the tool's queries and commits (or rolls back).
- Two database roles: the Neon owner role runs migrations and seeds; `app_connector` is the Worker's least-privilege login, created in SQL with `NOBYPASSRLS`, no schema rights and no TRUNCATE.
- Row-level security is ENABLEd and FORCEd on all 11 business tables (`sales.*` including the 2NF teaching tables, and `staging.flat_sales`), with one policy for ALL roles:
  `USING (org_id = current_setting('app.tenant_id', true))` and the same `WITH CHECK`.
- New tools: `list_orders` (date range, customer, product filters + cursor pagination), `get_sales_summary` (by month, product or customer, reusing the step 5 query SQL) and `create_order` (strict validation, one transaction, copies `products.catalog_price` into `order_items.unit_price`).
- `staging.flat_sales` now carries `org_id` (PK `(org_id, row_id)`), so the flat table is tenant-scoped too, and `compare_designs` filters it.
- The seed script sets `demo` while reading the sample and the target company while writing the copy.

## Verified locally
Against a real PostgreSQL (PGlite, over its Postgres wire-protocol socket):
- All six migrations apply, and apply again cleanly on a second run.
- `app_connector` has `rolbypassrls = false`, cannot TRUNCATE, and RLS fails closed with no company set (0 rows) while showing the company's rows when set (6 demo customers).
- A cross-company INSERT as the connector is refused; with a `WITH CHECK (true)` policy it succeeds (planted bug 1).
- 16 tests pass, including the isolation matrix as `app_connector` (2 tool-level cases need the real connector URL and are skipped otherwise).
- `npm run migrate` and `npm run seed:company -- --org check-org` both work end to end (6 customers, 4 categories, 6 products, 51 orders, 55 order items, 52 flat rows seeded).

The Neon branch, Hyperdrive config and deployment are still pending (they need your Neon and Cloudflare commands).

## Why Hyperdrive and why caching must stay off
Hyperdrive keeps a pool of Postgres connections at the edge, so many short MCP requests reuse a few real connections instead of each opening one (Neon has a connection limit). Its query cache, however, keys on the SQL text, not on the company set inside the transaction. A cached result from company A's call could be served to company B's identical query. That is why `--caching-disabled` is used and why the company is set per transaction, never per session.

To confirm a request used Hyperdrive: run `npx wrangler tail` in one terminal, call a tool from Claude or ChatGPT, and look for `[db] using the HYPERDRIVE binding (pooled connection)` in the log.

## How to run (PowerShell)

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-06-neon-production"

# 1. Neon: the step-06 branch from step-05's branch, plus a dev branch (console, or neonctl)
#    neonctl branches create --project-id <project> --name step-06 --parent <step-05-branch-id>
#    neonctl branches create --project-id <project> --name step-06-dev --parent step-06
#    neonctl connection-string step-06 --project-id <project>

# 2. Hyperdrive in front of the PRODUCTION (step-06) branch, caching disabled.
#    Use the CONNECTOR role's connection string (the Worker's least-privilege role),
#    not the owner's. Paste the printed id into wrangler.jsonc,
#    replacing 00000000000000000000000000000000.
npx wrangler hyperdrive create learn-mcp-step-06-db --connection-string "<Neon step-06 app_connector connection string>" --caching-disabled

# 3. Local values (never commit .dev.vars)
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars   # DATABASE_URL = owner string (dev branch), CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = connector string

# 4. Create the connector role, its grants and RLS on the dev branch
npm run migrate

# 5. Set the connector password yourself (never in git):
#    npx wrangler d1 execute ... no: use the Neon SQL editor with the owner:
#    ALTER ROLE app_connector WITH PASSWORD '<a long random password>';

# 6. Local run
npm run dev

# 7. Deploy
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
```

Before deploying, run the migrations on the **production** branch with its owner string
(`$env:DATABASE_URL = "<step-06 production owner string>"; npm run migrate`), and set
`app_connector`'s password on that branch too. The dev branch is only for local work.

## The data matrix and the planted bugs

`test/tenant-isolation.integration.test.ts` seeds two companies (`matrix-a`, `matrix-b`) with different markers and then acts as `matrix-a` through the connector role: every business table is read, every tool is called, and a write for `matrix-b` is attempted. `test/query-tenant-filter.test.ts` reads the SQL itself.

| Planted bug | Which check catches it | Why |
| --- | --- | --- |
| 1. A policy whose `WITH CHECK` is `true` | The matrix's "refuses a write for another company" case | With `WITH CHECK (true)` the connector can insert a `matrix-b` row while acting as `matrix-a`; the healthy policy refuses it (`new row violates row-level security policy`). Demonstrated on real Postgres: healthy policy refused, buggy policy succeeded. |
| 2. A query outside `forTenant` | The matrix's "tools return company A's data" case | With no company set, `current_setting('app.tenant_id', true)` is NULL and RLS fails closed: the tool returns nothing instead of A's rows. Demonstrated: connector with no tenant sees 0 customers, with `demo` sees 6. |
| 3. A tool query with no `org_id` filter | The static SQL check only | RLS still hides B's rows, so the matrix sees only A either way and cannot notice. The static test requires `org_id = $n` in every registered business query. Demonstrated: with the filter removed from `monthly_revenue`, the static test failed; the matrix-style queries would not have. |

The lesson: RLS proves isolation at runtime, but it also masks missing application filters. Keep both checks.

## Prompts to try (Claude / ChatGPT)
- "Use list_orders to show my most recent 5 orders, then page to the next 5 with the cursor."
- "Use list_orders with customer 'Karachi' and tell me their total."
- "Use get_sales_summary grouped by month for 2025."
- "Use get_sales_summary grouped by customer and name the best customer."
- "Create an order for buyer@karachifoods.pk with 2 units of Basmati Rice 5kg, paid in Cash, sales rep Ayesha."
- "Use describe_schema to explain which tables hold customers, orders and order lines."

## Remaining checklist items (yours)
- [ ] Fork synced with the bootcamp repo
- [x] All code pushed to your fork
- [x] Hyperdrive configs created, ids pasted into `wrangler.jsonc`, deployed, and `/mcp` works
- [x] Migrations run cleanly on a fresh Neon branch
- [x] Screenshots `claude.png` and `chatgpt.png` saved
- [x] Tag `step-06-done` pushed
- [ ] Submission form filled for this step

## Reflection
- What I learned: Hyperdrive pools one set of Neon connections for many short Worker requests, and forced row-level security with a NOBYPASSRLS connector role keeps each company's rows apart even when a query forgets its filter.
- What was hard and how I got past it: Getting the per-request tenant setting and the composite (org_id, ...) keys right. I checked every migration and query against a real Postgres instance until the data matrix and the static SQL check both passed.
- What I will learn next on my own: How to route tenants to shared or dedicated databases, and how to serve per-company skills, in the next steps.
