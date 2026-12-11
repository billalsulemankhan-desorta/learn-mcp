Live `/mcp` URL: `https://<paste your deployed /mcp URL here>`

# Stockroom Inventory: capstone notes

Stockroom Inventory is Stockroom's second product: an AI-native inventory and
purchasing MCP app for the same small distributors and retailers. Staff and
managers ask Claude or ChatGPT in plain words ("what should we reorder?",
"how much stock do we hold?") and the right screen appears in the chat.

This is a capstone built from a brief, not an extension of the sales server.
The brief is `README.md` in this folder; this file is the design record.

## Agreed architecture

One Cloudflare Worker serves `/mcp` (streamable HTTP), the OAuth pages and the
queue consumer. Better Auth on D1 owns identity, companies, invitations and
roles. Business data lives in Neon Postgres, reached through Hyperdrive with
query caching off. Per-user draft and rate-limit state lives in a Durable
Object. CSV imports run through a Queue. Skills are served as MCP resources.

```mermaid
flowchart TD
  U[Staff or manager in Claude / ChatGPT] -->|OAuth token| W[Cloudflare Worker: learn-mcp-step-21]
  W -->|verify token, audience| T[Tenant context: company, user, role from D1]
  T --> S[MCP server: tools, widgets, skills]
  S -->|fixed parameterized SQL| N[(Neon Postgres: inventory schema, forced RLS)]
  S -->|PO draft, rate limit| D[UserState Durable Object: org:orgId:user:userId]
  S -->|price list / stock count| Q[Queue: inventory imports]
  Q -->|tenant envelope re-checked| C[Queue consumer]
  C --> N
  S -->|skill source| K[Skills over MCP: weekly-reorder-review + company playbook]
  W -->|auth, invitations| A[(D1: users, organizations, members, OAuth)]
  W --> H[Hyperdrive: pooling, caching off] --> N
  W --> V[(Workers KV: org:orgId:settings)]
```

The deployment is one Worker per environment (`learn-mcp-step-21`,
`-staging`, `-production`). Every company shares the same Neon tables; row-level
security keeps them apart (see `TENANCY.md`). A dedicated database per company
is a documented option, not a feature of this product.

## Tenants and roles

- A company is a Better Auth organization. The company comes only from the
  verified token; no tool accepts a company or user id.
- The inventory domain speaks of **manager** and **staff**. They map onto
  Better Auth's member roles as little as possible: owner and admin are
  managers, member is staff (`inventoryRole()` in `src/tenant.ts`, the one
  place the mapping lives).
- **Staff** can read everything in their company, receive deliveries, record
  sales, returns and damage, count stock through a CSV import and build a PO
  draft. **Managers** can also change the catalog, suppliers and settings,
  adjust stock, approve or cancel purchase orders, and import a price list.
- Membership and role are re-read from D1 on every request, so removal or
  demotion applies on the next call, even with a still-valid token. Queued
  imports re-check it again before writing anything.

## Data model (3NF)

Schema `inventory` in Neon (migrations in `db/migrations/`):

| Table | Holds | Why it is here |
| --- | --- | --- |
| `suppliers` | name, contact, lead time, terms, notes | one row per supplier; terms are not repeated on orders |
| `products` | SKU, name, category, unit, reorder rule, cost, sale price, supplier | one row per product; category is a plain value of the product |
| `stock_movements` | product, type, signed quantity, reason, reference, user, time | the ledger: stock is derived from it, never stored twice |
| `purchase_orders` | supplier, status, dates, notes, creator, approver | one row per order; supplier details are referenced, not copied |
| `purchase_order_items` | product, quantity, unit cost copied at order time | the agreed cost stays even after a price change |
| `company_settings` | currency, fiscal year, buffer, lead time, reorder rules, approvers | per-company config and the playbook |
| `imports`, `import_rows` | one row per CSV import and per line | idempotent background imports, with failed rows kept |
| `audit_log` | user, tool, ok, reason, duration | who did what, never the arguments |

`inventory.stock_on_hand` is a **view** (not a table) with
`security_invoker = true`: on-hand is the sum of the ledger, and the view still
obeys the reader's row-level security. The intentional copy is
`purchase_order_items.unit_cost` (the price agreed at order time).

## Tools and widgets

| Tool | Kind | Screen | Who |
| --- | --- | --- | --- |
| `list_products` | read | - | all |
| `get_product` | read | - | all |
| `create_product`, `update_product` | write | - | manager |
| `get_stock_levels` | read | stock table | all |
| `record_stock_movement` | write | - | staff (receive/sale/return/damage), manager (adjustment/count) |
| `list_suppliers`, `get_supplier` | read | - | all |
| `create_supplier`, `update_supplier` | write | - | manager |
| `get_reorder_suggestions` | read | reorder form | all |
| `list_purchase_orders` | read | - | all |
| `get_purchase_order` | read | purchase-order card | all |
| `create_purchase_order` | write | - | all (starts pending approval) |
| `approve_purchase_order` | write | - | manager |
| `mark_purchase_order_sent` | write | - | all |
| `receive_purchase_order` | write | - | all |
| `cancel_purchase_order` | write (destructive, confirms first) | - | manager |
| `add_to_po_draft`, `view_po_draft`, `remove_from_po_draft`, `clear_po_draft`, `submit_po_draft` | read/write | PO draft | all |
| `import_stock_csv` | write | - | manager (price list), all (stock count) |
| `get_import_status` | read | import status | all |
| `get_inventory_dashboard` | read | KPI dashboard | all |
| `get_company_settings`, `update_company_settings` | read / manager write | - | all / manager |
| `list_my_companies` | read | - | all |
| `invite_member`, `remove_member`, `list_company_members` | write/read | - | manager |

Six widgets are served as `ui://` resources:
`inventory-dashboard`, `stock-table`, `reorder-form`, `purchase-order-card`,
`po-draft`, `import-status`. The model picks a screen from the tool
descriptions, which say what each one shows; `get_inventory_dashboard` takes an
`intent` (stock_health, reorder_queue, po_pipeline, stock_value,
movement_trend, supplier_performance) and composes small blocks, so one widget
renders many dashboards.

## Extras chosen (3) and why

| Extra | Need | Why something simpler is not enough | Running cost |
| --- | --- | --- | --- |
| **Queues**: CSV import of a supplier price list or stock count, failed rows reported | A distributor gets a 200-line price list by email; updating it one product at a time in chat is slow and error-prone | A single tool call would hold the chat open, hit its timeout on a slow database, and lose everything on one bad row. A queue retries transient failures, records each row once (idempotent), and reports bad rows without losing good ones | About $0.40 per million messages; a 200-row import is 4 messages, so cents per month at this scale |
| **Durable Objects**: purchase-order draft across messages + per-user rate limits | A manager builds a PO over several messages ("add 40 rice", "change the supplier", "submit it"), and a lost draft means retyping it | Workers KV is eventually consistent and the MCP handler keeps no state between requests; the DO gives strongly consistent per-user state and an exact sliding-window limit that parallel calls cannot slip past | About $0.15 per million requests plus storage; tiny for a handful of users |
| **Skills**: `weekly-reorder-review` + per-company playbook | Managers have a house rule for reordering ("prepaid suppliers only", "owner approves over 100k"), and stockroom staff repeat the same Monday routine | A tool description cannot hold a multi-step procedure plus each company's rules; a prompt is one-shot and not company-scoped. A skill is a reusable procedure, and the playbook skill is generated per company from its settings, served only to that company with a private cache scope | No separate charge; skill resources ride on the Worker requests |

Left out, one line each:

- **Reference data and starter prompts (resources, prompts)**: the six widgets
  and 32 tools already cover the daily job, and the client asked for no prompt
  library; resources are used only where they earn it (company settings, skills).
- **Company SSO**: the client's customers are small distributors with email and
  password; SSO would add a real identity-provider setup nobody has asked for.
- **Enterprise tier (dedicated database)**: no customer has asked for physical
  separation; shared tables with forced RLS are cheaper and simpler to migrate.
- **Search by meaning (pgvector)**: the product answers from structured stock,
  supplier and order data with exact filters, not from documents; supplier
  terms are short and searched by supplier name. Skipped, as the brief allows.
- **Fast, slightly stale data (KV)**: kept only for the settings cache, which
  is part of tenant-scoped configuration, not sold as an extra; stock levels
  must be exact, so they are never cached.
- **Workflows (PO approval with waiting)**: the approval is one manager action,
  and the delivery arrives as a receive call; a durable wait would add a
  Workflow the client does not need yet.
- **Tasks (month-end valuation report)**: the KPI dashboard answers valuation
  on demand in one read; a long-running report is not needed at this size.
- **Events (`stock.low`, `po.approved`, `delivery.received`)**: removed from
  the inherited code. The dashboard and the PO status already answer what
  changed, and the client has no place to receive pushes yet; adding it later
  is one queue plus an outbox.
- **Self-serve plans and billing (Stripe)**: removed and never called. This is
  a bespoke client deployment invoiced directly, so a checkout page adds no
  value; usage limits are handled by the per-user rate limit.
- **Directory listing**: a custom connector for named clients, not a public
  product to be found in a directory (see `CLIENT.md`).
- **Enterprise SSO, billing, Tasks, Workflows extensions**: same reasoning;
  each has a documented fallback through plain tools where relevant.

Known limits and fallbacks:

| Limit | What happens | Fallback |
| --- | --- | --- |
| Skills over MCP not supported by a client | The skill is not listed | The same procedure is in the tool descriptions; the playbook is readable through `get_company_settings` and `company://settings` |
| Widgets not rendered | The tool still returns a text summary | Every tool returns a readable text result next to the structured one |
| Elicitation not supported | `cancel_purchase_order` returns a sealed `confirmationToken` with `previewOnly` | Call again with `confirmationToken` |
| No CSV import | The queue path is the only bulk entry | Use `record_stock_movement` per line; the catalog is small |
| Stock can go stale if two people count at once | Each count writes a delta from the level it read | The ledger keeps every row, so a mistake is corrected by another count, never erased |
| One shared database for every company | A loud neighbour shares compute | Per-user limits today; a dedicated database is the documented next step |

## Evaluation

The automated eval (`npm run evals` for tool choice, `npm run evals:inventory`
for screen choice) needs the deployed staging URL, a token and an Anthropic key.
It has not been run here (nothing is deployed). Fill the columns after the
manual pass in each client; `evals/results.md` and `evals/inventory-results.md`
hold the detail.

| # | Prompt id | Expected tool | Claude (manual) | ChatGPT (manual) |
| --- | --- | --- | --- | --- |
| 1 | `stock-low` | get_stock_levels |  |  |
| 2 | `stock-one-product` | get_stock_levels |  |  |
| 3 | `product-history` | get_product |  |  |
| 4 | `product-create` | create_product |  |  |
| 5 | `product-update` | update_product |  |  |
| 6 | `supplier-list` | list_suppliers |  |  |
| 7 | `supplier-create` | create_supplier |  |  |
| 8 | `movement-receive` | record_stock_movement |  |  |
| 9 | `movement-sale` | record_stock_movement |  |  |
| 10 | `movement-count` | record_stock_movement |  |  |
| 11 | `reorder-what` | get_reorder_suggestions |  |  |
| 12 | `po-list` | list_purchase_orders |  |  |
| 13 | `po-one` | get_purchase_order |  |  |
| 14 | `po-create` | create_purchase_order |  |  |
| 15 | `po-approve` | approve_purchase_order |  |  |
| 16 | `po-sent` | mark_purchase_order_sent |  |  |
| 17 | `po-receive` | receive_purchase_order |  |  |
| 18 | `po-cancel` | cancel_purchase_order |  |  |
| 19 | `draft-add` | add_to_po_draft |  |  |
| 20 | `draft-view` | view_po_draft |  |  |
| 21 | `draft-submit` | submit_po_draft |  |  |
| 22 | `import-price-list` | import_stock_csv |  |  |
| 23 | `import-status` | get_import_status |  |  |
| 24 | `dashboard-health` | get_inventory_dashboard |  |  |
| 25 | `no-tool` | (no tool) |  |  |

Automated run: pending a deployment. Manual run: pending.

## Setup for a new client

1. Create the client's Neon project (or branch) and apply the migrations:
   `$env:DATABASE_URL = "<owner string>"; npm run migrate`.
2. Create the Cloudflare resources (KV, D1, Hyperdrive with caching off, the
   import queue and its DLQ) and paste the ids into `wrangler.jsonc`
   (`DEPLOYMENT.md` has every command).
3. Apply the D1 auth migrations: `npm run d1:migrate:production`.
4. Set `BETTER_AUTH_SECRET` and `REQUEST_STATE_SECRET` with `wrangler secret put`.
5. Deploy, sign in, create the company, and invite its staff.
6. Seed a starter catalog into their company:
   `npm run seed:demo -- --org <their-org-id>` (the org id is in D1,
   `SELECT id, name FROM organization;`). Or `npm run seed:demo` for the two
   sample companies.
7. Ask a manager to set currency, reorder rules and approvers in
   `update_company_settings`, then run the weekly reorder review once with them.

## Three-minute demo script

1. **0:00-0:30** "This is Stockroom Inventory. I'm signed in as a manager of
   Acme Distributors in Claude." Ask: "How is our stock looking?" The KPI
   dashboard appears (low stock, out of stock, value).
2. **0:30-1:10** "Show me what is low." The stock table appears. Point at one
   row: on hand 4, reorder point 20.
3. **1:10-1:50** "What should we reorder?" The reorder form groups lines by
   supplier. Add a line to the draft: "add 40 bags of RICE-5KG from Karachi
   Wholesale." Then "what is in my draft?" The draft widget shows it; submit it.
4. **1:50-2:20** Open the new PO card: "show me PO-2026-0003." Approve it as a
   manager, then receive the delivery: stock goes up in the ledger.
5. **2:20-2:50** Import a price list CSV and poll the status: done rows and one
   failed row with its reason.
6. **2:50-3:00** Close on the price: "$99 a month per company, and the first
   week of setup is included."

## Price

**Suggested price: $99 per month per company** (up to 15 users and 3 locations),
plus a one-time **$1,500 onboarding** for data import, playbook setup and
training. Enterprise or multi-database customers: from $299/month.

The costs behind it (small deployment, one company):

| Item | Monthly cost |
| --- | --- |
| Cloudflare Workers paid plan (base, includes allowances) | $5 |
| Workers requests, KV reads, Durable Object requests, Queue messages at this scale | $3-8 |
| Neon Launch plan (compute + storage for one small database) | $19-25 |
| Domain, email, monitoring, backup share | $3 |
| **Total running cost** | **$30-41** |
| Support and upgrades (a few hours a month, at $50/hour) | $100-150 |
| **Suggested price** | **$99** |

At $99 the infrastructure is covered several times over, but support is where
the money goes: the price assumes light support and paid onboarding. The
justification to the client is not the server bill - it is a week of stockroom
work saved, mistakes avoided in reorder decisions, and a purchase history that
answers questions in seconds. See `CLIENT.md` for the proposal that uses this.

## Required reading

Of the four services on the "Sell the work, not the software" page, I would sell
**the inventory-and-purchasing assistant as a done-for-you deployment** first,
to small distributors and wholesalers like Acme - companies with 5 to 30 staff,
a stockroom, and a spreadsheet that only one person understands. The result I
would price is **a weekly reorder and stock review they can trust**: a
reorder list per supplier, purchase orders raised and approved in chat, and a
dashboard they check in the morning. That is the work they already do, priced
per result at **$99 per company per month** with a **$1,500 setup**. I would not
start with a self-serve public listing: these buyers want someone to import
their data, set their rules and answer the phone.

## Reflection

- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
