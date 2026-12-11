# Inventory screen eval results

This file is written by `npm run evals:inventory`. Run it once the staging
server is deployed (and, for the model-choice column, with `ANTHROPIC_API_KEY`
set in `.dev.vars`). The manual Claude and ChatGPT columns are filled in by
hand after the cross-client pass in `TEST-PLAN.md`.

| Prompt | Expected | Chosen (API) | Intent | Widget | Claude (manual) | ChatGPT (manual) |
| --- | --- | --- | --- | --- | --- | --- |
| health-overview | get_inventory_dashboard -> inventory-dashboard | not run | stock_health | - |  |  |
| health-low-count | get_inventory_dashboard -> inventory-dashboard | not run | stock_health | - |  |  |
| reorder-week | get_inventory_dashboard -> inventory-dashboard | not run | reorder_queue | - |  |  |
| reorder-one-supplier | get_reorder_suggestions -> reorder-form | not run | - | - |  |  |
| pipeline-open | get_inventory_dashboard -> inventory-dashboard | not run | po_pipeline | - |  |  |
| pipeline-value | get_inventory_dashboard -> inventory-dashboard | not run | po_pipeline | - |  |  |
| value-category | get_inventory_dashboard -> inventory-dashboard | not run | stock_value | - |  |  |
| value-margin | get_inventory_dashboard -> inventory-dashboard | not run | stock_value | - |  |  |
| trend-fortnight | get_inventory_dashboard -> inventory-dashboard | not run | movement_trend | - |  |  |
| trend-received-vs-sold | get_inventory_dashboard -> inventory-dashboard | not run | movement_trend | - |  |  |
| supplier-rank | get_inventory_dashboard -> inventory-dashboard | not run | supplier_performance | - |  |  |
| supplier-open-orders | get_inventory_dashboard -> inventory-dashboard | not run | supplier_performance | - |  |  |
| stock-list | get_stock_levels -> stock-table | not run | - | - |  |  |
| stock-low-list | get_stock_levels -> stock-table | not run | - | - |  |  |
| po-card | get_purchase_order -> purchase-order-card | not run | - | - |  |  |
| po-card-status | get_purchase_order -> purchase-order-card | not run | - | - |  |  |
| draft-view | view_po_draft -> po-draft | not run | - | - |  |  |
| draft-add | add_to_po_draft -> po-draft | not run | - | - |  |  |
| import-status | get_import_status -> import-status | not run | - | - |  |  |
| weekly-review-skill | get_reorder_suggestions -> reorder-form | not run | - | - |  |  |
