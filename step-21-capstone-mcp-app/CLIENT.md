# Client file: Karachi Hardware & Sanitary Supplies

A small distributor in Karachi (14 staff, two warehouses, about 900 SKUs)
that Stockroom Inventory is sold to. This file records the discovery
interview, the proposal, the price, the demo feedback and the acceptance tests
in the client's own words.

## 1. Discovery notes (30-minute interview)

**Date:** 2026-12-08 · **On the call:** the owner (Mr. Faisal), the warehouse
supervisor (Ms. Hina) and us. **What they use today:** an Excel workbook per
warehouse, a WhatsApp group for reorder requests, and a notebook for deliveries.

What they told us:

- "We find out something is finished when a customer is at the counter."
  Low stock is noticed too late because the sheet is only as fresh as the last
  person who updated it.
- "Two people update the same sheet and one saves over the other." There is no
  single truth for on-hand stock; counts disagree between the sheet and the shelf.
- Reordering is a Monday ritual: Hina walks the warehouse with a printed list,
  writes quantities on paper, and Faisal approves by signing it. Then someone
  emails or phones three suppliers. It takes half a day.
- Supplier price lists arrive as emails with an attached CSV/Excel file. Someone
  retypes the prices. "We are always one typo away from selling at a loss."
- Deliveries are checked against the paper order, and the stock sheet is
  updated days later, so stock is wrong for days after every delivery.
- "I don't want another dashboard I have to log into. My team lives in chat."
  They already use Claude at the office for email drafts.

**Decision maker:** Mr. Faisal (owner). **Budget hint:** he spends "a few
thousand rupees a month" on the Excel consultation and would pay for something
that removes the Monday walk. He asked whether it works with the ChatGPT team
account, which is why the same server serves both clients.

## 2. One-page proposal

**What we propose.** Stockroom Inventory: an inventory and purchasing assistant
that runs inside Claude and ChatGPT. Staff ask in plain words; the app shows the
stock table, the reorder form, the purchase-order card or the KPI dashboard.

**In scope:**

- Products, stock levels and a stock ledger (receipts, sales, returns, damage,
  counts, adjustments) per company, with two warehouses as two companies if
  they want separate books, or one company with categories today.
- Suppliers and purchase orders: raise, approve, send, receive; a draft that
  survives between messages.
- Reorder suggestions from each product's reorder point and quantity.
- Supplier price-list and stock-count imports from CSV, with failed rows
  reported.
- The `weekly-reorder-review` skill and a per-company playbook (reorder rules,
  approvers).
- Sign-in with their own email addresses, manager and staff roles, and one
  company that cannot see another company's data.
- A KPI dashboard and a three-minute demo.

**Out of scope (for now):**

- Accounting or invoicing (we can export to their accountant).
- Barcode scanners and hardware.
- A dedicated database per company (available as an enterprise option).
- Single sign-on with their own identity provider.
- Native mobile apps: Claude and ChatGPT are the app.
- Payments or subscriptions inside the chat.

**What they provide:** a sample export of their product list, supplier list and
current stock, one manager's rules for reordering, and a test company to try it.

**Timeline:** one week of setup (data import, rules, training) after the
database and deployment are created.

## 3. Price

**$99/month per company** for up to 15 users and 3 locations, plus **$1,500
one-time onboarding** (data import, playbook setup, training, two weeks of
tuning). Extra locations: $25/month each. Enterprise (dedicated database,
SSO): from $299/month.

The costs behind it, per month (one company, small usage):

| Item | Cost |
| --- | --- |
| Cloudflare Workers paid plan (base) | $5 |
| Workers, KV, Durable Object and Queue usage at this size | $3-8 |
| Neon Launch plan (one small database) | $19-25 |
| Domain, email, monitoring share | $3 |
| **Infrastructure total** | **$30-41** |
| Support and upgrades (light, 2-3 hours at $50/h) | $100-150 |
| **Price** | **$99** |

The price covers infrastructure comfortably and part of support; the onboarding
fee covers the real work of importing their data and learning their rules. The
client-facing justification is the half-day Monday ritual and the pricing typos,
not the server bill.

## 4. Demo feedback

**Demo date:** 2026-12-09, 25 minutes, over a shared screen in Claude with the
Staging deployment and the two sample companies.

What we showed: the KPI dashboard, the low-stock table, the reorder form, the PO
draft over three messages, approval and receiving a delivery, and a price-list
import with one deliberately bad row.

What they said:

- Mr. Faisal: "The approval is the part I like - I can see who approved what."
  He asked that a manager-only approval be impossible for staff to fake; the
  server answers that (role re-checked on every call), and we showed it.
- Ms. Hina: "Can it tell me the price I paid last time?" Not yet as a trend; the
  product history shows movements, and the PO lines keep the agreed cost. We
  added the received-value column on the supplier dashboard.
- Ms. Hina: "The import report is the best part - it told me exactly which line
  was wrong." She asked for the row number in the message; the widget shows it.
- Mr. Faisal: "What happens if the internet is down?" The app is unreachable
  (it runs in the chat), but no data is lost: the database is the source of
  truth and a failed write returns an error the user can retry.
- They asked for invoicing in a later phase. Recorded as out of scope.

Changes made from the feedback: the supplier dashboard's received-value column,
and clearer wording on the import failure table (row number plus reason).

## 5. Acceptance tests, in the client's words

| # | The client says | How it was checked | Result |
| --- | --- | --- | --- |
| 1 | "When I ask what's low, I see every item at or below its reorder level - and my company's items only." | Automated: stock-level query and cross-tenant suite (RLS, guessed ids) | **passed** (automated) |
| 2 | "A price list I paste in updates my costs, and any bad line comes back with a reason instead of being lost." | Automated: CSV parser, import consumer, idempotent retry, refused imports | **passed** (automated) |
| 3 | "The reorder list tells me what to buy from each supplier and roughly what it will cost." | Automated: reorder-suggestion unit tests and dashboard intent coverage | **passed** (automated) |
| 4 | "I can build a purchase order over a few messages, submit it, and a manager approves it." | Manual in Claude/ChatGPT after deployment (needs the client's account) | **pending the client run** |
| 5 | "I can see what one stock item has done - received, sold, counted - without opening a spreadsheet." | Manual in Claude/ChatGPT after deployment (needs the client's account) | **pending the client run** |

Tenant isolation is never acceptable to fail: test 1 would stop a release.
