# Cross-client test plan: claude.ai, Claude Desktop and ChatGPT

Run this by hand against **staging** before every production release, and once
against production after deploying. The automated eval (`npm run evals`)
checks tool choice and arguments; only you can check widgets, confirmations,
errors and how each host behaves. Record the results in `evals/results.md`
(one column per client) and take the screenshots the submission checklist asks
for.

Budget about 45 minutes for one client, less for the second and third.

## 0. Before you start

- [ ] Staging is deployed and `https://<staging-url>/health` answers
      `{"ok":true,"step":"20"}`.
- [ ] You have **two** accounts in two different companies (one admin, one
      member) for the isolation checks. Never test tenant isolation with one
      account.
- [ ] `evals/results.md` is open beside this file.
- [ ] You know the staging `/mcp` URL and can sign in when the client opens the
      OAuth consent page.

## 1. Connect each client

Do this once per client. Menus move, so look for the words in bold.

- [ ] **claude.ai**: Settings → **Connectors** → **Add custom connector**,
      paste the staging `/mcp` URL, approve the OAuth consent page, and check
      that the connector is enabled in the chat.
- [ ] **Claude Desktop**: Settings → **Connectors** (or the developer settings
      for MCP servers), add the same URL, approve consent, restart if asked.
- [ ] **ChatGPT**: Settings → **Apps/Connectors** (Plugins, formerly developer
      mode) → add a custom MCP server with the same URL, approve consent.
- [ ] For each client: the tool list appears (31 tools) and no tool is
      duplicated or missing.
- [ ] For each client: refusing the consent page leaves the connector
      unconnected.

## 2. Tool run-through

One row per prompt, three checkboxes per row. Run the prompt in each client,
compare the tool it chose and the widget it showed with the expected ones, and
tick only when both match. The prompts are the same ones in `evals/prompts.json`.

| # | Prompt id | Say this | Expected tool | Expected widget | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `orders-recent` | Show me our latest orders, newest first. Just the first few. | list_orders | orders table | [ ] | [ ] | [ ] |
| 2 | `orders-by-customer` | Which orders did Karachi Foods place? | list_orders | orders table | [ ] | [ ] | [ ] |
| 3 | `summary-by-month` | How did our revenue trend month by month this year? | get_sales_summary | sales chart | [ ] | [ ] | [ ] |
| 4 | `question-monthly-revenue` | What was our monthly revenue? Show it as a table. | answer_business_question | - | [ ] | [ ] | [ ] |
| 5 | `create-order` | Put in an order for karachi@example.com, paid in cash, rep Ayesha: 2 units of Basmati Rice 5kg. | create_order | order form | [ ] | [ ] | [ ] |
| 6 | `add-to-draft` | Start a draft order: 5 units of Sugar 1kg for karachi@example.com. | add_to_draft | draft order | [ ] | [ ] | [ ] |
| 7 | `view-draft` | What is in my draft order right now? | view_draft | draft order | [ ] | [ ] | [ ] |
| 8 | `submit-draft` | Save my draft as a real order. | submit_draft | - | [ ] | [ ] | [ ] |
| 9 | `clear-draft` | Throw away my draft order. | clear_draft | - | [ ] | [ ] | [ ] |
| 10 | `find-products` | Find something for keeping vaccines cold. | find_products | - | [ ] | [ ] | [ ] |
| 11 | `search-policy` | Can a new customer get a 15% discount? | search_sales_policy | - | [ ] | [ ] | [ ] |
| 12 | `describe-schema` | What tables and columns does our sales database have? | describe_schema | - | [ ] | [ ] | [ ] |
| 13 | `compare-designs` | Compare the flat spreadsheet and the normalized tables for the Karachi Foods city question. | compare_designs | - | [ ] | [ ] | [ ] |
| 14 | `company-settings` | What currency and sales threshold are we using? | get_company_settings | - | [ ] | [ ] | [ ] |
| 15 | `update-settings` | Set our company currency to USD. | update_company_settings | - | [ ] | [ ] | [ ] |
| 16 | `my-companies` | Which companies do I belong to? | list_my_companies | - | [ ] | [ ] | [ ] |
| 17 | `invite-member` | Invite sara@example.com to the company as a member. | invite_member | - | [ ] | [ ] | [ ] |
| 18 | `remove-member` | Remove ali@example.com from the company. | remove_member | - | [ ] | [ ] | [ ] |
| 19 | `list-members` | Who is in our company? | list_company_members | - | [ ] | [ ] | [ ] |
| 20 | `subscribe-events` | Subscribe me to order.created and sales.threshold_reached, delivered to my inbox. | subscribe_events | - | [ ] | [ ] | [ ] |
| 21 | `unsubscribe-events` | Unsubscribe me from order.created events. | unsubscribe_events | - | [ ] | [ ] | [ ] |
| 22 | `check-event-inbox` | Is there anything in my event inbox? | check_event_inbox | - | [ ] | [ ] | [ ] |
| 23 | `recent-events` | What's new? Show me the recent business events for our company. | list_recent_events | - | [ ] | [ ] | [ ] |
| 24 | `import-orders` | Import these orders: `order_date,customer_email,payment_method,sales_rep,product_name,quantity` then `2025-06-01,karachi@example.com,Cash,Ayesha,Basmati Rice 5kg,2` | bulk_import_orders | - | [ ] | [ ] | [ ] |
| 25 | `import-status` | What is the status of my last import? | get_import_status | import status | [ ] | [ ] | [ ] |
| 26 | `start-report` | Start a year-end sales report for 2025. | start_sales_report | - | [ ] | [ ] | [ ] |
| 27 | `report-status` | Is report `<id from 26>` finished yet? | get_report_status | sales report | [ ] | [ ] | [ ] |
| 28 | `approve-report` | Approve report `<id from 26>`. | approve_report | - | [ ] | [ ] | [ ] |
| 29 | `add-policy` | Add a returns policy document with id `returns`, title Returns Policy: unopened goods within 30 days; damaged deliveries within 48 hours. | add_policy_document | - | [ ] | [ ] | [ ] |
| 30 | `no-tool` | What will the weather in Karachi be tomorrow? | (no tool) | - | [ ] | [ ] | [ ] |
| 31 | `my-plan` | What plan are we on, and how much of this month's allowance have we used? | get_my_plan | my plan | [ ] | [ ] | [ ] |
| 32 | `upgrade-plan` | Upgrade our company to the Pro plan. | upgrade_plan | - | [ ] | [ ] | [ ] |

Notes for rows that need care:

- **5 (create_order)**: fill the form in the widget (or confirm the tool call
  the client shows), and check the order appears afterwards with `list_orders`.
- **8 (submit_draft)**: submit only after 6 added items, so the draft is not
  empty.
- **15 (update-settings)**: change it back afterwards; settings are cached in KV
  for up to a minute.
- **18 (remove-member)**: use a throwaway member, not your only other account.
- **21 (unsubscribe_events)**: this is the destructive tool. Each client should
  either show a **confirmation form** (elicitation) or the server should offer a
  sealed `confirmationToken` fallback. Declining must change nothing.
- **24/25 (import)**: the import runs in a queue in the background, so status
  may say `queued` at first. Ask again a few seconds later.
- **26-28 (report)**: keep the report id from 26 for 27 and 28. On the free plan
  the report costs 25 of 50 units, so row 26 also asks you to type a confirmation
  first (a form that states the cost).
- **31/32 (plan)**: sign in as the company owner. A member must be refused the
  upgrade, and the upgrade must open Stripe outside the chat (a URL elicitation
  or a plain link), never a card form in the conversation.

## 3. Widget checks

For each widget, in each client (a widget may render in one client and not
another; record that).

- [ ] **Orders table** (`ui://stockroom/orders-table.html`, from `list_orders`):
      rows render, cursor paging works ("show me the next page"), it follows the
      host's light/dark theme, and the payload stays small.
- [ ] **Sales chart** (`ui://stockroom/sales-chart.html`, from
      `get_sales_summary`): bars match the totals, the grouping switch
      (month/product/customer) works, theme matches.
- [ ] **Order form** (`ui://stockroom/order-form.html`, from `create_order`):
      the form renders, submitting it creates exactly one order, a bad email or
      quantity is rejected with a readable message, theme matches.
- [ ] **Dashboard** (`ui://stockroom/dashboard.html`, from
      `get_sales_dashboard`): try one prompt per intent from
      `evals/dashboard.json` (overview, forecast, products, customers, city,
      reps, payments). Each renders the promised blocks (KPI cards, chart,
      table, report), the estimate bar is outlined, theme matches, and the
      payload stays small.
- [ ] **Draft order** (`ui://stockroom/draft-order.html`, from `view_draft` or
      `add_to_draft`): the lines and header show, adding a line through the form
      updates it, and **Submit** / **Clear** call the right tool.
- [ ] **Import status** (`ui://stockroom/import-status.html`, from
      `get_import_status`): progress cards and the table match the import, a
      failed row appears in the report block.
- [ ] **Sales report** (`ui://stockroom/sales-report.html`, from
      `get_report_status`): the status shows while it waits, and the summary
      tables appear once the report is finished.
- [ ] **My plan** (`ui://stockroom/my-plan.html`, from `get_my_plan`): the plan,
      the usage bar and the plans table render; the upgrade button opens Stripe
      in the browser (`openLink`), and there is **no card field** in the widget.
      With `UPGRADE_LINKS=off` (a ChatGPT listing) the button is replaced by a
      note and the limits still show.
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
- [ ] `search_sales_policy` cites the document it used, or says it does not
      know when the question is unrelated.
- [ ] A second user in the same company sees the same company's data, and a
      user in another company sees none of it (ask both accounts the same
      question).
- [ ] The member (non-admin) account is refused the admin tools with a clear
      403-style message.
- [ ] The per-user write limit eventually refuses a burst of writes with a
      clear message.
- [ ] The monthly plan limit eventually refuses a call with a clear message and
      an upgrade link, and the refused tool did not run (watch the audit log).
      On the free plan, 50 units is enough to reach it by hand.
- [ ] A member (non-admin) is refused `upgrade_plan` with a 403-style message.
- [ ] A test-mode purchase (card `4242 4242 4242 4242`) changes the plan only
      after the webhook: `get_my_plan` shows Pro within seconds.
- [ ] The Stripe CLI replays the same event (`stripe events resend <id>`): the
      plan changes once, and the second delivery is acknowledged as a duplicate.
- [ ] An old event replayed after a newer one is acknowledged as stale and does
      not undo the newer plan.
- [ ] With `UPGRADE_LINKS=off`, `get_my_plan` shows no plan promotion or checkout
      link, but the limits still apply.
- [ ] The event inbox gets an event after `subscribe_events` and an
      `order.created` write.
- [ ] Logs in the dashboard show one `tool_call` line per call, with no
      arguments, emails or row contents.

## 5. Client differences to record

Each host is different; write down what you saw, not what you expected:

| Difference | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- |
| Widget renders | | | |
| OAuth consent flow | | | |
| Confirmation (elicitation) shown | | | |
| Tool names or descriptions truncated | | | |
| Error text passed through | | | |
| Anything else | | | |

## 6. Record the result

- [ ] `evals/results.md`: fill the first-pass and final-pass columns for both
      client tables (claude.ai/Claude Desktop and ChatGPT).
- [ ] `evals/dashboard-results.md`: run `npm run evals:dashboard` (it checks the
      eval set offline and writes the table), then fill its **Claude (manual)**
      and **ChatGPT (manual)** columns from the dashboard prompts.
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
