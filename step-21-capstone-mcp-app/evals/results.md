# Eval results: the manual pass

Fill this in after running all 25 prompts in claude.ai (or Claude Desktop) and in ChatGPT.
Widgets can only be checked here; the automated run in `evals/results-automated.md` checks tool choice and arguments only.
Use `pass` or `fail`, and write the failure (wrong tool, wrong widget, bad argument) in Notes.
If a tool description changes, run it again and keep both the first and the final result.

The prompts, expected tools and expected widgets are the ones in `evals/prompts.json`.

| # | Prompt id | Expected tool | Expected widget | Claude first | Claude final | ChatGPT first | ChatGPT final | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `stock-low` | get_stock_levels | stock-table |  |  |  |  |  |
| 2 | `stock-one-product` | get_stock_levels | stock-table |  |  |  |  |  |
| 3 | `product-history` | get_product | - |  |  |  |  |  |
| 4 | `product-create` | create_product | - |  |  |  |  |  |
| 5 | `product-update` | update_product | - |  |  |  |  |  |
| 6 | `supplier-list` | list_suppliers | - |  |  |  |  |  |
| 7 | `supplier-create` | create_supplier | - |  |  |  |  |  |
| 8 | `movement-receive` | record_stock_movement | - |  |  |  |  |  |
| 9 | `movement-sale` | record_stock_movement | - |  |  |  |  |  |
| 10 | `movement-count` | record_stock_movement | - |  |  |  |  |  |
| 11 | `reorder-what` | get_reorder_suggestions | reorder-form |  |  |  |  |  |
| 12 | `po-list` | list_purchase_orders | - |  |  |  |  |  |
| 13 | `po-one` | get_purchase_order | purchase-order-card |  |  |  |  |  |
| 14 | `po-create` | create_purchase_order | - |  |  |  |  |  |
| 15 | `po-approve` | approve_purchase_order | - |  |  |  |  |  |
| 16 | `po-sent` | mark_purchase_order_sent | - |  |  |  |  |  |
| 17 | `po-receive` | receive_purchase_order | - |  |  |  |  |  |
| 18 | `po-cancel` | cancel_purchase_order | - |  |  |  |  |  |
| 19 | `draft-add` | add_to_po_draft | po-draft |  |  |  |  |  |
| 20 | `draft-view` | view_po_draft | po-draft |  |  |  |  |  |
| 21 | `draft-submit` | submit_po_draft | - |  |  |  |  |  |
| 22 | `import-price-list` | import_stock_csv | - |  |  |  |  |  |
| 23 | `import-status` | get_import_status | import-status |  |  |  |  |  |
| 24 | `dashboard-health` | get_inventory_dashboard | inventory-dashboard |  |  |  |  |  |
| 25 | `no-tool` | (no tool) | - |  |  |  |  |  |

## Tool-set review

Review the whole set after the first run, not one tool at a time. List every pair the model
confused or that could answer the same request, your proposal (merge, rename, remove), and the decision.

| Tools | Problem seen | Proposal | Decision |
| --- | --- | --- | --- |
| `get_stock_levels` / `get_inventory_dashboard` |  |  |  |
| `get_reorder_suggestions` / `get_inventory_dashboard` |  |  |  |
| `create_purchase_order` / `submit_po_draft` |  |  |  |
| `approve_purchase_order` / `receive_purchase_order` |  |  |  |

## Summary

| Client | Passed | Failed | Notes |
| --- | --- | --- | --- |
| claude.ai / Claude Desktop |  |  |  |
| ChatGPT |  |  |  |
