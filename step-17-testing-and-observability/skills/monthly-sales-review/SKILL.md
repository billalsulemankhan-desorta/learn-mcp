---
name: monthly-sales-review
description: Prepare a monthly sales review for the signed-in company. Use when the user asks for a monthly review, a sales recap, or what to focus on next month.
---

# Monthly sales review

Use this procedure when someone asks for a monthly sales review. It combines the
server's tools: `get_sales_summary`, `list_orders` and `search_sales_policy`.

## 1. Pick the month

- If the user names a month, use its first and last day as `fromDate` and `toDate`.
- If not, review the previous calendar month.

## 2. Pull the numbers

1. Call `get_sales_summary` with `groupBy: "month"` for the date range. This renders
   the **Sales chart** widget; keep it.
2. Call `get_sales_summary` with `groupBy: "product"` for the same range.
3. Call `get_sales_summary` with `groupBy: "customer"` for the same range.
4. Call `list_orders` for the range with `limit: 20`. This renders the **Orders**
   table; do not paste the whole table into your reply.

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
