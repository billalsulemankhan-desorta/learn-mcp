import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  DASHBOARD_HTML,
  DRAFT_ORDER_HTML,
  IMPORT_STATUS_HTML,
  MY_PLAN_HTML,
  ORDER_FORM_HTML,
  ORDERS_TABLE_HTML,
  SALES_CHART_HTML,
  SALES_REPORT_HTML,
} from "./generated";
import {
  DASHBOARD_URI,
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  MY_PLAN_URI,
  ORDER_FORM_URI,
  ORDERS_TABLE_URI,
  SALES_CHART_URI,
  SALES_REPORT_URI,
} from "./uris";

export {
  DASHBOARD_URI,
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  MY_PLAN_URI,
  ORDER_FORM_URI,
  ORDERS_TABLE_URI,
  SALES_CHART_URI,
  SALES_REPORT_URI,
} from "./uris";

/**
 * The widget library, one entry per screen.
 *
 * Each description is written for the model: it says what the screen shows and
 * which tool feeds it, so the model can pick between screens that look similar
 * (a chart of a summary vs. the full dashboard).
 */
const WIDGETS = [
  {
    name: "Sales dashboard",
    uri: DASHBOARD_URI,
    html: DASHBOARD_HTML,
    description:
      "Intent-driven dashboard: renders the KPI cards, tables, charts and notes that get_sales_dashboard composes for one sales question.",
  },
  {
    name: "Orders table",
    uri: ORDERS_TABLE_URI,
    html: ORDERS_TABLE_HTML,
    description:
      "Interactive table of the signed-in company's orders, with cursor paging through list_orders.",
  },
  {
    name: "Sales chart",
    uri: SALES_CHART_URI,
    html: SALES_CHART_HTML,
    description:
      "Bar chart of get_sales_summary totals by month, product or customer for the signed-in company.",
  },
  {
    name: "Order form",
    uri: ORDER_FORM_URI,
    html: ORDER_FORM_HTML,
    description:
      "Form that creates an order for the signed-in company by calling create_order back through the host.",
  },
  {
    name: "Draft order",
    uri: DRAFT_ORDER_URI,
    html: DRAFT_ORDER_HTML,
    description:
      "Your draft order: its lines and header, a form to add a line, and buttons that call submit_draft or clear_draft.",
  },
  {
    name: "Import status",
    uri: IMPORT_STATUS_URI,
    html: IMPORT_STATUS_HTML,
    description:
      "Progress cards and a table for the signed-in company's order imports, fed by get_import_status.",
  },
  {
    name: "Sales report",
    uri: SALES_REPORT_URI,
    html: SALES_REPORT_HTML,
    description:
      "A year-end sales report's status and summary (months, top products, top customers), fed by get_report_status.",
  },
  {
    name: "My plan",
    uri: MY_PLAN_URI,
    html: MY_PLAN_HTML,
    description:
      "The signed-in company's plan, this month's usage and the available plans, fed by get_my_plan; the upgrade button opens Stripe outside the chat.",
  },
];

/**
 * Registers each widget once as a ui:// resource with the MCP Apps MIME type.
 * Tools point at these URIs with _meta.ui.resourceUri.
 */
export function registerWidgetResources(server: McpServer): void {
  for (const widget of WIDGETS) {
    registerAppResource(
      server,
      widget.name,
      widget.uri,
      {
        description: widget.description,
        _meta: { ui: { prefersBorder: true } },
      },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: RESOURCE_MIME_TYPE,
            text: widget.html,
          },
        ],
      }),
    );
  }
}
