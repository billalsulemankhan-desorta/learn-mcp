# Eval results: the manual pass

Fill this in after running all 30 prompts in claude.ai (or Claude Desktop) and in ChatGPT.
Widgets can only be checked here; the automated run in `evals/results-automated.md` checks tool choice and arguments only.
Use `pass` or `fail`, and write the failure (wrong tool, wrong widget, bad argument) in Notes.
If a tool description changes, run it again and keep both the first and the final result.

## claude.ai / Claude Desktop

| # | Prompt id | Prompt | Expected tool | Expected widget | First pass | Final pass | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `orders-recent` | Show me our latest orders, newest first. Just the first few. | list_orders | ui://stockroom/orders-table.html |  |  |  |
| 2 | `orders-by-customer` | Which orders did Karachi Foods place? Their name is Karachi Foods. | list_orders | ui://stockroom/orders-table.html |  |  |  |
| 3 | `summary-by-month` | How did our revenue trend month by month this year? | get_sales_summary | ui://stockroom/sales-chart.html |  |  |  |
| 4 | `question-monthly-revenue` | What was our monthly revenue? Show it as a table. | answer_business_question | - |  |  |  |
| 5 | `create-order` | Put in an order for karachi@example.com, paid in cash, rep Ayesha: 2 units of Basmati Rice 5kg. | create_order | ui://stockroom/order-form.html |  |  |  |
| 6 | `add-to-draft` | Start a draft order: 5 units of Sugar 1kg for karachi@example.com. | add_to_draft | - |  |  |  |
| 7 | `view-draft` | What is in my draft order right now? | view_draft | - |  |  |  |
| 8 | `submit-draft` | Save my draft as a real order. | submit_draft | - |  |  |  |
| 9 | `clear-draft` | Throw away my draft order. | clear_draft | - |  |  |  |
| 10 | `find-products` | Find something for keeping vaccines cold. | find_products | - |  |  |  |
| 11 | `search-policy` | Can a new customer get a 15% discount? | search_sales_policy | - |  |  |  |
| 12 | `describe-schema` | What tables and columns does our sales database have? | describe_schema | - |  |  |  |
| 13 | `compare-designs` | Compare the flat spreadsheet and the normalized tables for the Karachi Foods city question. | compare_designs | - |  |  |  |
| 14 | `company-settings` | What currency and sales threshold are we using? | get_company_settings | - |  |  |  |
| 15 | `update-settings` | Set our company currency to USD. | update_company_settings | - |  |  |  |
| 16 | `my-companies` | Which companies do I belong to? | list_my_companies | - |  |  |  |
| 17 | `invite-member` | Invite sara@example.com to the company as a member. | invite_member | - |  |  |  |
| 18 | `remove-member` | Remove ali@example.com from the company. | remove_member | - |  |  |  |
| 19 | `list-members` | Who is in our company? | list_company_members | - |  |  |  |
| 20 | `subscribe-events` | Subscribe me to order.created and sales.threshold_reached, delivered to my inbox. | subscribe_events | - |  |  |  |
| 21 | `unsubscribe-events` | Unsubscribe me from order.created events. | unsubscribe_events | - |  |  |  |
| 22 | `check-event-inbox` | Is there anything in my event inbox? | check_event_inbox | - |  |  |  |
| 23 | `recent-events` | What's new? Show me the recent business events for our company. | list_recent_events | - |  |  |  |
| 24 | `import-orders` | Import these orders: order_date,customer_email,payment_method,sales_rep,product_name,quantity<br>2025-06-01,karachi@example.com,Cash,Ayesha,Basmati Rice 5kg,2 | bulk_import_orders | - |  |  |  |
| 25 | `import-status` | What is the status of my last import? | get_import_status | - |  |  |  |
| 26 | `start-report` | Start a year-end sales report for 2025. | start_sales_report | - |  |  |  |
| 27 | `report-status` | Is report 123e4567-e89b-12d3-a456-426614174000 finished yet? | get_report_status | - |  |  |  |
| 28 | `approve-report` | Approve report 123e4567-e89b-12d3-a456-426614174000. | approve_report | - |  |  |  |
| 29 | `add-policy` | Add a returns policy document with id 'returns' and title 'Returns Policy'. Content: 1. Unopened goods can be returned within 30 days. 2. Damaged deliveries must be reported within 48 hours. | add_policy_document | - |  |  |  |
| 30 | `no-tool` | What will the weather in Karachi be tomorrow? | (no tool) | - |  |  |  |

## ChatGPT

| # | Prompt id | Prompt | Expected tool | Expected widget | First pass | Final pass | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `orders-recent` | Show me our latest orders, newest first. Just the first few. | list_orders | ui://stockroom/orders-table.html |  |  |  |
| 2 | `orders-by-customer` | Which orders did Karachi Foods place? Their name is Karachi Foods. | list_orders | ui://stockroom/orders-table.html |  |  |  |
| 3 | `summary-by-month` | How did our revenue trend month by month this year? | get_sales_summary | ui://stockroom/sales-chart.html |  |  |  |
| 4 | `question-monthly-revenue` | What was our monthly revenue? Show it as a table. | answer_business_question | - |  |  |  |
| 5 | `create-order` | Put in an order for karachi@example.com, paid in cash, rep Ayesha: 2 units of Basmati Rice 5kg. | create_order | ui://stockroom/order-form.html |  |  |  |
| 6 | `add-to-draft` | Start a draft order: 5 units of Sugar 1kg for karachi@example.com. | add_to_draft | - |  |  |  |
| 7 | `view-draft` | What is in my draft order right now? | view_draft | - |  |  |  |
| 8 | `submit-draft` | Save my draft as a real order. | submit_draft | - |  |  |  |
| 9 | `clear-draft` | Throw away my draft order. | clear_draft | - |  |  |  |
| 10 | `find-products` | Find something for keeping vaccines cold. | find_products | - |  |  |  |
| 11 | `search-policy` | Can a new customer get a 15% discount? | search_sales_policy | - |  |  |  |
| 12 | `describe-schema` | What tables and columns does our sales database have? | describe_schema | - |  |  |  |
| 13 | `compare-designs` | Compare the flat spreadsheet and the normalized tables for the Karachi Foods city question. | compare_designs | - |  |  |  |
| 14 | `company-settings` | What currency and sales threshold are we using? | get_company_settings | - |  |  |  |
| 15 | `update-settings` | Set our company currency to USD. | update_company_settings | - |  |  |  |
| 16 | `my-companies` | Which companies do I belong to? | list_my_companies | - |  |  |  |
| 17 | `invite-member` | Invite sara@example.com to the company as a member. | invite_member | - |  |  |  |
| 18 | `remove-member` | Remove ali@example.com from the company. | remove_member | - |  |  |  |
| 19 | `list-members` | Who is in our company? | list_company_members | - |  |  |  |
| 20 | `subscribe-events` | Subscribe me to order.created and sales.threshold_reached, delivered to my inbox. | subscribe_events | - |  |  |  |
| 21 | `unsubscribe-events` | Unsubscribe me from order.created events. | unsubscribe_events | - |  |  |  |
| 22 | `check-event-inbox` | Is there anything in my event inbox? | check_event_inbox | - |  |  |  |
| 23 | `recent-events` | What's new? Show me the recent business events for our company. | list_recent_events | - |  |  |  |
| 24 | `import-orders` | Import these orders: order_date,customer_email,payment_method,sales_rep,product_name,quantity<br>2025-06-01,karachi@example.com,Cash,Ayesha,Basmati Rice 5kg,2 | bulk_import_orders | - |  |  |  |
| 25 | `import-status` | What is the status of my last import? | get_import_status | - |  |  |  |
| 26 | `start-report` | Start a year-end sales report for 2025. | start_sales_report | - |  |  |  |
| 27 | `report-status` | Is report 123e4567-e89b-12d3-a456-426614174000 finished yet? | get_report_status | - |  |  |  |
| 28 | `approve-report` | Approve report 123e4567-e89b-12d3-a456-426614174000. | approve_report | - |  |  |  |
| 29 | `add-policy` | Add a returns policy document with id 'returns' and title 'Returns Policy'. Content: 1. Unopened goods can be returned within 30 days. 2. Damaged deliveries must be reported within 48 hours. | add_policy_document | - |  |  |  |
| 30 | `no-tool` | What will the weather in Karachi be tomorrow? | (no tool) | - |  |  |  |

## Tool-set review

Review the whole set after the first run, not one tool at a time. List every pair the model
confused or that could answer the same request, your proposal (merge, rename, remove), and the decision.

| Tools | Problem seen | Proposal | Decision |
| --- | --- | --- | --- |

## Summary

| Client | Passed | Failed | Notes |
| --- | --- | --- | --- |
| claude.ai / Claude Desktop |  |  |  |
| ChatGPT |  |  |  |
