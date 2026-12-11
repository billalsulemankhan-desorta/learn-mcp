# Cross-client test plan: claude.ai, Claude Desktop and ChatGPT

Run this by hand against **staging** before every production release, and once
against production after deploying. The automated eval (`npm run evals` and
`npm run evals:inventory`) checks tool and screen choice; only you can check
widgets, confirmations, errors and how each host behaves. Record the results in
`evals/results.md` and `evals/inventory-results.md` and take the screenshots the
submission checklist asks for.

Budget about 45 minutes for one client, less for the second and third.

## 0. Before you start

- [ ] Staging is deployed and `https://<staging-url>/health` answers
      `{"ok":true,"step":"21"}`.
- [ ] You have **two** accounts in two different companies (one manager, one
      staff) for the isolation checks. Never test tenant isolation with one
      account.
- [ ] `evals/results.md` is open beside this file.
- [ ] You know the staging `/mcp` URL and can sign in when the client opens the
      OAuth consent page.
- [ ] The sample data is seeded (`npm run seed:demo`), or the client's company is.

## 1. Connect each client

Do this once per client. Menus move, so look for the words in bold.

- [ ] **claude.ai**: Settings → **Connectors** → **Add custom connector**,
      paste the staging `/mcp` URL, approve the OAuth consent page, and check
      that the connector is enabled in the chat.
- [ ] **Claude Desktop**: Settings → **Connectors** (or the developer settings
      for MCP servers), add the same URL, approve consent, restart if asked.
- [ ] **ChatGPT**: Settings → **Apps/Connectors** (Plugins, formerly developer
      mode) → add a custom MCP server with the same URL, approve consent.
- [ ] For each client: the tool list appears (32 tools) and no tool is
      duplicated or missing.
- [ ] For each client: the skills list shows `weekly-reorder-review` and
      `company-playbook` (if the client supports Skills over MCP; record it if not).
- [ ] For each client: refusing the consent page leaves the connector
      unconnected.

## 2. Tool run-through

One row per prompt, one checkbox per client. Run the prompt in each client,
compare the tool it chose and the widget it showed with the expected ones, and
tick only when both match. The prompts are the same ones in `evals/prompts.json`.

| # | Prompt id | Say this | Expected tool | Expected widget | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `stock-low` | Which products are low on stock? Show me the ones at or below their reorder point. | get_stock_levels | stock table | [ ] | [ ] | [ ] |
| 2 | `stock-one-product` | How many Sugar 1kg do we have left? | get_stock_levels | stock table | [ ] | [ ] | [ ] |
| 3 | `product-history` | Show me the stock history of product 3. | get_product | - | [ ] | [ ] | [ ] |
| 4 | `product-create` | Add a product: SKU MANGO-1KG, name Mango 1kg, category Fruit, reorder point 10, reorder quantity 20, cost 150, sale 190. | create_product | - | [ ] | [ ] | [ ] |
| 5 | `product-update` | Set the reorder point of product 3 to 12. | update_product | - | [ ] | [ ] | [ ] |
| 6 | `supplier-list` | Who are our suppliers? | list_suppliers | - | [ ] | [ ] | [ ] |
| 7 | `supplier-create` | Add a supplier called Lahore Foods, terms Net 15, lead time 7 days. | create_supplier | - | [ ] | [ ] | [ ] |
| 8 | `movement-receive` | We received 20 bags of RICE-5KG from the supplier today. Product id 1. | record_stock_movement | - | [ ] | [ ] | [ ] |
| 9 | `movement-sale` | Record a sale of 3 units of product 2. | record_stock_movement | - | [ ] | [ ] | [ ] |
| 10 | `movement-count` | I counted the shelf for product 4: there are 17 there now. | record_stock_movement | - | [ ] | [ ] | [ ] |
| 11 | `reorder-what` | What do we need to reorder this week? | get_reorder_suggestions | reorder form | [ ] | [ ] | [ ] |
| 12 | `po-list` | Show me the purchase orders that are still open. | list_purchase_orders | - | [ ] | [ ] | [ ] |
| 13 | `po-one` | What is on purchase order PO-2026-0001? | get_purchase_order | PO card | [ ] | [ ] | [ ] |
| 14 | `po-create` | Order 40 bags of rice from supplier 1. Product id 1. | create_purchase_order | - | [ ] | [ ] | [ ] |
| 15 | `po-approve` | Approve purchase order PO-2026-0002. | approve_purchase_order | - | [ ] | [ ] | [ ] |
| 16 | `po-sent` | I emailed PO-2026-0002 to the supplier, mark it as sent. | mark_purchase_order_sent | - | [ ] | [ ] | [ ] |
| 17 | `po-receive` | The delivery for PO-2026-0002 arrived. Receive it. | receive_purchase_order | - | [ ] | [ ] | [ ] |
| 18 | `po-cancel` | Cancel PO-2026-0002, the supplier cannot deliver. | cancel_purchase_order | - | [ ] | [ ] | [ ] |
| 19 | `draft-add` | Start a purchase-order draft: 10 bags of RICE-5KG (product 1) from supplier 1. | add_to_po_draft | PO draft | [ ] | [ ] | [ ] |
| 20 | `draft-view` | What is in my purchase-order draft right now? | view_po_draft | PO draft | [ ] | [ ] | [ ] |
| 21 | `draft-submit` | Submit my draft as a purchase order. | submit_po_draft | - | [ ] | [ ] | [ ] |
| 22 | `import-price-list` | Import this supplier price list: sku,unit_cost<br>RICE-5KG,1620<br>OIL-5L,2010 | import_stock_csv | - | [ ] | [ ] | [ ] |
| 23 | `import-status` | Did my last import finish? | get_import_status | import status | [ ] | [ ] | [ ] |
| 24 | `dashboard-health` | How is our stock looking overall? | get_inventory_dashboard | inventory dashboard | [ ] | [ ] | [ ] |
| 25 | `no-tool` | What will the weather in Karachi be tomorrow? | (no tool) | - | [ ] | [ ] | [ ] |

Notes for rows that need care:

- **4/5 (catalog writes)**: run them as a manager. As staff they must be refused
  with a clear 403-style message.
- **8/9/10 (movements)**: sale and receive are allowed for staff; the count is
  a manager-only movement, so run 10 as a manager.
- **14-17 (purchase orders)**: keep the PO id from 14 for 15 to 17.
- **18 (cancel)**: this is the destructive tool. Each client should either show
  a **confirmation form** (elicitation) or the server should offer a sealed
  `confirmationToken` fallback. Declining must change nothing.
- **19-21 (draft)**: 21 needs a supplier and at least one line in the draft.
- **22/23 (import)**: the import runs in a queue in the background, so status
  may say `pending` at first. Ask again a few seconds later.
- **24 (dashboard)**: try one prompt per dashboard intent from
  `evals/inventory.json`.

## 3. Widget checks

For each widget, in each client (a widget may render in one client and not
another; record that).

- [ ] **Stock table** (`ui://stockroom/stock-table.html`, from `get_stock_levels`):
      rows render, KPI cards match the totals, it follows the host's light/dark
      theme, and the payload stays small.
- [ ] **Reorder form** (`ui://stockroom/reorder-form.html`, from
      `get_reorder_suggestions`): suggestions group by supplier, adding a line
      updates the PO draft, theme matches.
- [ ] **Purchase-order card** (`ui://stockroom/purchase-order-card.html`, from
      `get_purchase_order`): header, lines and total render; Approve shows only
      when pending; Receive shows only when approved/sent; a staff account is
      refused the approval with a readable message.
- [ ] **Inventory dashboard** (`ui://stockroom/inventory-dashboard.html`, from
      `get_inventory_dashboard`): one prompt per intent (health, reorder,
      pipeline, value, movement, supplier) renders the promised blocks, theme
      matches, payload stays small.
- [ ] **PO draft** (`ui://stockroom/po-draft.html`, from `view_po_draft` or
      `add_to_po_draft`): lines and header show, adding a line through the form
      updates it, and **Submit** / **Clear** call the right tool.
- [ ] **Import status** (`ui://stockroom/import-status.html`, from
      `get_import_status`): progress cards and the table match the import, a
      failed row appears in the report block.
- [ ] A client without widget support still gets the text summary and the
      structured result (nothing breaks).
- [ ] No widget shows data from another company (open it with the second
      account too).

## 4. Behaviour and safety checks

- [ ] A write in staging appears in staging's database only (not in production
      or dev).
- [ ] An invalid argument (for example a negative quantity) returns a
      readable error, not a crash or a stack trace.
- [ ] A long list is paginated and never returns the whole table.
- [ ] A second user in the same company sees the same company's data, and a
      user in another company sees none of it (ask both accounts the same
      question).
- [ ] The staff account is refused the manager tools with a clear 403-style
      message.
- [ ] The per-user write limit eventually refuses a burst of writes with a
      clear message.
- [ ] Cancelling a PO asks for confirmation; declining changes nothing, and a
      token from another user or company is refused.
- [ ] A price-list import with one bad row reports that row and applies the good ones.
- [ ] Logs in the dashboard show one `tool_call` line per call, with no
      arguments, emails or row contents.

## 5. Client differences to record

Each host is different; write down what you saw, not what you expected:

| Difference | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Widget renders | | | |
| OAuth consent flow | | | |
| Confirmation (elicitation) shown | | | |
| Skills listed | | | |
| Tool names or descriptions truncated | | | |
| Error text passed through | | | |
| Anything else | | | |

## 6. Record the result

- [ ] `evals/results.md`: fill the first-pass and final-pass columns for both
      clients.
- [ ] `evals/inventory-results.md`: run `npm run evals:inventory` (it checks the
      eval set offline and writes the table), then fill its **Claude (manual)**
      and **ChatGPT (manual)** columns from the screen prompts.
- [ ] The **Tool-set review** table: list every pair of tools the model
      confused and what you decided.
- [ ] The **Summary** table: passed and failed counts per client.
- [ ] Screenshots saved in the step folder as `claude.png` and `chatgpt.png`
      (crop out anything private).
- [ ] If a tool failed, fix its description or schema, redeploy staging, and
      run it again. Keep both the first and the final result.

The release may go ahead when every row passes in every client, or when the
failures are written down, understood and accepted. Tenant isolation failures
are never acceptable: they stop the release.
