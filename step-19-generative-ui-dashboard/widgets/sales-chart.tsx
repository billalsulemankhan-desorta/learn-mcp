import { BarChart } from "./blocks";
import { baseStyles, useStructuredResult } from "./shared";
import type { ChartBlock } from "./view-model";

interface SalesSummary {
  groupBy: "month" | "product" | "customer";
  rows: Record<string, unknown>[];
  rowCount: number;
  totalRevenue: string;
  note: string;
}

function labelOf(groupBy: SalesSummary["groupBy"], row: Record<string, unknown>): string {
  if (groupBy === "month") return String(row.month ?? "");
  if (groupBy === "product") return String(row.product_name ?? "");
  return String(row.customer_name ?? "");
}

function valueOf(groupBy: SalesSummary["groupBy"], row: Record<string, unknown>): number {
  return Number(groupBy === "customer" ? (row.total_spend ?? 0) : (row.revenue ?? 0));
}

/** Linked to get_sales_summary: one bar per group, rendered by the shared BarChart. */
export function SalesChart() {
  const summary = useStructuredResult<SalesSummary>();

  if (!summary) return <p style={baseStyles}>Waiting for the summary…</p>;

  const block: ChartBlock = {
    kind: "chart",
    title: `Sales by ${summary.groupBy}`,
    series: summary.rows.map((row) => ({
      label: labelOf(summary.groupBy, row),
      value: valueOf(summary.groupBy, row),
    })),
    valueLabel: "Revenue",
    note: `Total revenue ${summary.totalRevenue} across ${summary.rowCount} group(s). ${summary.note}`,
  };

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <BarChart block={block} />
    </div>
  );
}
