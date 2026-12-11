/**
 * The ui:// URIs in one place.
 *
 * Tools, the intent catalog, the eval set and the tests all name a widget by
 * URI. Keeping them here means they never have to import the generated widget
 * bundles (src/widgets/generated.ts) just to learn a name.
 */
export const DASHBOARD_URI = "ui://stockroom/inventory-dashboard.html";
export const STOCK_TABLE_URI = "ui://stockroom/stock-table.html";
export const REORDER_FORM_URI = "ui://stockroom/reorder-form.html";
export const PO_CARD_URI = "ui://stockroom/purchase-order-card.html";
export const PO_DRAFT_URI = "ui://stockroom/po-draft.html";
export const IMPORT_STATUS_URI = "ui://stockroom/import-status.html";

/** Every widget resource the server registers, for tests and the eval check. */
export const WIDGET_URIS = [
  DASHBOARD_URI,
  STOCK_TABLE_URI,
  REORDER_FORM_URI,
  PO_CARD_URI,
  PO_DRAFT_URI,
  IMPORT_STATUS_URI,
] as const;
