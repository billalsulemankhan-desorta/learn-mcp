import { createRoot } from "react-dom/client";
import type { JSX } from "react";
import { Dashboard } from "./dashboard";
import { DraftOrder } from "./draft-order";
import { ImportStatus } from "./import-status";
import { MyPlan } from "./my-plan";
import { OrderForm } from "./order-form";
import { OrdersTable } from "./orders-table";
import { SalesChart } from "./sales-chart";
import { SalesReport } from "./sales-report";

/**
 * One bundle, one entry per screen. The build script writes one ui:// HTML
 * file per key, each with data-widget set to that key; the host serves only
 * the file a tool points at, and the code for the other screens is inert.
 */
const components: Record<string, () => JSX.Element> = {
  dashboard: Dashboard,
  "orders-table": OrdersTable,
  "sales-chart": SalesChart,
  "order-form": OrderForm,
  "draft-order": DraftOrder,
  "import-status": ImportStatus,
  "sales-report": SalesReport,
  "my-plan": MyPlan,
};

const root = document.getElementById("root");
const widget = root?.dataset.widget ?? "";
const Component = components[widget];

if (root && Component) {
  createRoot(root).render(<Component />);
}
