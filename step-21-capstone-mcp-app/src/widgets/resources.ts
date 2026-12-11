import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  IMPORT_STATUS_HTML,
  INVENTORY_DASHBOARD_HTML,
  PO_DRAFT_HTML,
  PURCHASE_ORDER_CARD_HTML,
  REORDER_FORM_HTML,
  STOCK_TABLE_HTML,
} from "./generated";
import {
  DASHBOARD_URI,
  IMPORT_STATUS_URI,
  PO_CARD_URI,
  PO_DRAFT_URI,
  REORDER_FORM_URI,
  STOCK_TABLE_URI,
} from "./uris";

export {
  DASHBOARD_URI,
  IMPORT_STATUS_URI,
  PO_CARD_URI,
  PO_DRAFT_URI,
  REORDER_FORM_URI,
  STOCK_TABLE_URI,
} from "./uris";

/**
 * The widget library, one entry per screen.
 *
 * Each description is written for the model: it says what the screen shows and
 * which tool feeds it, so the model can pick between screens that look similar
 * (a stock table vs. the KPI dashboard).
 */
const WIDGETS = [
  {
    name: "Inventory dashboard",
    uri: DASHBOARD_URI,
    html: INVENTORY_DASHBOARD_HTML,
    description:
      "Intent-driven dashboard: renders the KPI cards, tables and charts that get_inventory_dashboard composes for one inventory question (stock health, reorder queue, purchase-order pipeline, stock value, movement trend, supplier performance).",
  },
  {
    name: "Stock table",
    uri: STOCK_TABLE_URI,
    html: STOCK_TABLE_HTML,
    description:
      "Table of the signed-in company's products with stock on hand, reorder point and supplier, fed by get_stock_levels.",
  },
  {
    name: "Reorder form",
    uri: REORDER_FORM_URI,
    html: REORDER_FORM_HTML,
    description:
      "Suggested reorder lines grouped by supplier, with a form per supplier that adds lines to the purchase-order draft, fed by get_reorder_suggestions.",
  },
  {
    name: "Purchase-order card",
    uri: PO_CARD_URI,
    html: PURCHASE_ORDER_CARD_HTML,
    description:
      "One purchase order: its status, supplier, dates, line items and total, fed by get_purchase_order.",
  },
  {
    name: "Purchase-order draft",
    uri: PO_DRAFT_URI,
    html: PO_DRAFT_HTML,
    description:
      "Your per-user purchase-order draft built over several messages: lines, supplier and notes, with a form to add a line and buttons that call submit_po_draft or clear_po_draft.",
  },
  {
    name: "Import status",
    uri: IMPORT_STATUS_URI,
    html: IMPORT_STATUS_HTML,
    description:
      "Progress cards and a table for the signed-in company's supplier price-list and stock-count imports, fed by get_import_status.",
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
