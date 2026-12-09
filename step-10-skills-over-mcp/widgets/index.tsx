import { createRoot } from "react-dom/client";
import type { JSX } from "react";
import { OrderForm } from "./order-form";
import { OrdersTable } from "./orders-table";
import { SalesChart } from "./sales-chart";

const components: Record<string, () => JSX.Element> = {
  "orders-table": OrdersTable,
  "sales-chart": SalesChart,
  "order-form": OrderForm,
};

const root = document.getElementById("root");
const widget = root?.dataset.widget ?? "";
const Component = components[widget];

if (root && Component) {
  createRoot(root).render(<Component />);
}
