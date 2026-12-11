import { createRoot } from "react-dom/client";
import type { JSX } from "react";
import { Dashboard } from "./dashboard";
import { ImportStatus } from "./import-status";
import { PoDraft } from "./po-draft";
import { PurchaseOrderCard } from "./purchase-order-card";
import { ReorderForm } from "./reorder-form";
import { StockTable } from "./stock-table";

/**
 * One bundle, one entry per screen. The build script writes one ui:// HTML
 * file per key, each with data-widget set to that key; the host serves only
 * the file a tool points at, and the code for the other screens is inert.
 */
const components: Record<string, () => JSX.Element> = {
  "inventory-dashboard": Dashboard,
  "stock-table": StockTable,
  "reorder-form": ReorderForm,
  "purchase-order-card": PurchaseOrderCard,
  "po-draft": PoDraft,
  "import-status": ImportStatus,
};

const root = document.getElementById("root");
const widget = root?.dataset.widget ?? "";
const Component = components[widget];

if (root && Component) {
  createRoot(root).render(<Component />);
}
