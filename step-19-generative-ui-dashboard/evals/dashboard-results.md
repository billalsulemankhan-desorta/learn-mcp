# Dashboard eval results

Run: 2026-12-09T20:29:09.335Z. Prompts: 20 (evals/dashboard.json).

## Automated checks

- The eval set is valid: 20 prompts, every tool, intent and widget exists.
- STAGING_MCP_URL / STAGING_MCP_TOKEN are not set: the deployed check and the model-choice run were skipped.

## Prompt results

| Prompt | Expected | Chosen (API) | Intent | Widget | Claude (manual) | ChatGPT (manual) |
| --- | --- | --- | --- | --- | --- | --- |
| overview-this-month | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_overview | - |  |  |
| overview-quarter | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_overview | - |  |  |
| forecast-next-month | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_forecast | - |  |  |
| forecast-run-rate | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_forecast | - |  |  |
| products-top | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | top_products | - |  |  |
| products-this-year | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | top_products | - |  |  |
| customers-best | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | best_customers | - |  |  |
| customers-repeat | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | best_customers | - |  |  |
| city-revenue | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | revenue_by_city | - |  |  |
| city-orders | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | revenue_by_city | - |  |  |
| reps-ranking | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_rep_performance | - |  |  |
| reps-best | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_rep_performance | - |  |  |
| payments-split | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | payment_methods | - |  |  |
| payments-cash | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | payment_methods | - |  |  |
| orders-latest | list_orders -> ui://stockroom/orders-table.html | not run | - | - |  |  |
| orders-customer | list_orders -> ui://stockroom/orders-table.html | not run | - | - |  |  |
| draft-view | view_draft -> ui://stockroom/draft-order.html | not run | - | - |  |  |
| import-status | get_import_status -> ui://stockroom/import-status.html | not run | - | - |  |  |
| report-status | get_report_status -> ui://stockroom/sales-report.html | not run | - | - |  |  |
| monthly-review-skill | get_sales_dashboard -> ui://stockroom/dashboard.html | not run | sales_overview | - |  |  |

Fill the two manual columns with what you saw in each host: the tool it
called, the widget it rendered, or the problem. The API column checks the
model's choice only; widgets can only be checked in a host.
