import { baseStyles, colors, useStructuredResult } from "./shared";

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

/** Linked to get_sales_summary: one bar per group, sized against the largest. */
export function SalesChart() {
  const summary = useStructuredResult<SalesSummary>();

  if (!summary) return <p style={baseStyles}>Waiting for the summary…</p>;

  const max = Math.max(1, ...summary.rows.map((row) => valueOf(summary.groupBy, row)));

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <h2 style={{ fontSize: "15px", margin: "0 0 4px" }}>Sales by {summary.groupBy}</h2>
      <p style={{ margin: "0 0 12px", color: colors.muted }}>
        Total revenue {summary.totalRevenue} across {summary.rowCount} group(s).
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "6px" }}>
        {summary.rows.map((row, index) => {
          const value = valueOf(summary.groupBy, row);
          const width = `${Math.max(2, (value / max) * 100)}%`;
          return (
            <li key={index}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px" }}>
                <span>{labelOf(summary.groupBy, row)}</span>
                <span style={{ color: colors.muted }}>{value.toFixed(2)}</span>
              </div>
              <div
                role="img"
                aria-label={`${labelOf(summary.groupBy, row)}: ${value.toFixed(2)}`}
                style={{
                  height: "10px",
                  width,
                  borderRadius: "4px",
                  background: colors.accent,
                }}
              />
            </li>
          );
        })}
      </ul>
      <p style={{ margin: "12px 0 0", color: colors.muted, fontSize: "12px" }}>{summary.note}</p>
    </div>
  );
}
