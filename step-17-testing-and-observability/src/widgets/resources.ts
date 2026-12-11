import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { ORDER_FORM_HTML, ORDERS_TABLE_HTML, SALES_CHART_HTML } from "./generated";

export const ORDERS_TABLE_URI = "ui://stockroom/orders-table.html";
export const SALES_CHART_URI = "ui://stockroom/sales-chart.html";
export const ORDER_FORM_URI = "ui://stockroom/order-form.html";

const WIDGETS = [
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
