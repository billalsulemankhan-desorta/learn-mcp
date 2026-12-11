/**
 * The ui:// URIs in one place.
 *
 * Tools, the dashboard intent catalog, the eval set and the tests all name a
 * widget by URI. Keeping them here means they never have to import the
 * generated widget bundles (src/widgets/generated.ts) just to learn a name.
 */
export const DASHBOARD_URI = "ui://stockroom/dashboard.html";
export const ORDERS_TABLE_URI = "ui://stockroom/orders-table.html";
export const SALES_CHART_URI = "ui://stockroom/sales-chart.html";
export const ORDER_FORM_URI = "ui://stockroom/order-form.html";
export const DRAFT_ORDER_URI = "ui://stockroom/draft-order.html";
export const IMPORT_STATUS_URI = "ui://stockroom/import-status.html";
export const SALES_REPORT_URI = "ui://stockroom/sales-report.html";
export const MY_PLAN_URI = "ui://stockroom/my-plan.html";

/** Every widget resource the server registers, for tests and the eval check. */
export const WIDGET_URIS = [
  DASHBOARD_URI,
  ORDERS_TABLE_URI,
  SALES_CHART_URI,
  ORDER_FORM_URI,
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  SALES_REPORT_URI,
  MY_PLAN_URI,
] as const;
