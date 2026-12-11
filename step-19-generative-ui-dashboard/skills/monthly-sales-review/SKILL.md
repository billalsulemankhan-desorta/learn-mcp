---
name: monthly-sales-review
description: Prepare a monthly sales review for the signed-in company, or answer one sales question with the right dashboard. Use when the user asks for a monthly review, a sales recap, a forecast, a ranking, or what to focus on next month.
---

# Monthly sales review

Use this procedure when someone asks for a monthly sales review or one of the
sales questions below. It combines the server's tools:
`get_sales_dashboard`, `get_sales_summary`, `list_orders` and
`search_sales_policy`.

## 1. Pick the month

- If the user names a month, use its first and last day as `fromDate` and `toDate`.
- If not, review the previous calendar month.

## 2. Pick the screens

Each question maps to one tool and one widget. The widget is part of the tool
result: the host shows it, so never paste its rows into your reply.

| The user asks | Call | The widget shows |
| --- | --- | --- |
| "How are sales this month?" | `get_sales_dashboard` with `intent: "sales_overview"` | KPI cards + revenue chart |
| "What will we sell next month?" | `get_sales_dashboard` with `intent: "sales_forecast"` | KPI cards + chart + method report |
| "Which products earn most?" | `get_sales_dashboard` with `intent: "top_products"` | Product chart + table |
| "Who are our best customers?" | `get_sales_dashboard` with `intent: "best_customers"` | Customer table |
| "Where do customers buy from?" | `get_sales_dashboard` with `intent: "revenue_by_city"` | City chart + table |
| "Which rep is doing best?" | `get_sales_dashboard` with `intent: "sales_rep_performance"` | Rep table |
| "How do customers pay?" | `get_sales_dashboard` with `intent: "payment_methods"` | Payment chart |
| "Show the latest orders." | `list_orders` | Orders table with paging |
| "What is in my draft?" | `view_draft` | Draft order widget |
| "Did my import finish?" | (the import id from `bulk_import_orders`) then `get_import_status` | Import progress + table |
| "Where is my year-end report?" | `get_report_status` | Report widget |

For a full monthly review, call these in order:

1. `get_sales_dashboard` with `intent: "sales_overview"` for the month.
2. `get_sales_dashboard` with `intent: "top_products"` for the same range.
3. `get_sales_dashboard` with `intent: "best_customers"` for the same range.
4. `list_orders` for the range with `limit: 20`.
5. `get_sales_dashboard` with `intent: "sales_forecast"` when the user asks
   about next month. Say clearly that it is a run-rate estimate.

## 3. Check a rule before recommending anything

If you are about to suggest a discount, a return or a credit change, call
`search_sales_policy` first and cite the document and line it returns. If it
abstains, say the policies do not cover it and suggest asking a manager.

## 4. Write the summary

Keep it short and put the numbers in it:

- **Revenue**: the month's total, compared with the previous month if you have it.
- **Top product** and **top customer**: name them with their revenue.
- **What to watch**: one or two orders worth a second look (late payment method
  mix, an unusually large order, a customer that dropped).
- **Recommendations**: one to three concrete next actions, each tied to a number
  or a cited policy line.

## Rules

- Only talk about the signed-in company's data. Never compare with another company.
- Cite policy lines as `document_id line N`.
- If a tool returns an error, say what failed and what you would try next; do not invent numbers.
- Do not re-type a widget's table or chart in your reply. The widget shows it;
  you add at most two sentences about what it means.
