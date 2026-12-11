import { BlockList } from "./blocks";
import { baseStyles, colors, useStructuredResult } from "./shared";
import type { Block, StockTablePayload } from "./view-model";

/**
 * Linked to get_stock_levels: KPI cards for the company totals plus the stock
 * table. The server already scoped every row to the signed-in company.
 */
export function StockTable() {
  const payload = useStructuredResult<StockTablePayload>();
  if (!payload) return <p style={baseStyles}>Waiting for stock levels…</p>;

  const blocks: Block[] = [
    { kind: "kpi", title: "Active products", value: String(payload.totals.products) },
    {
      kind: "kpi",
      title: "Low stock",
      value: String(payload.totals.low_stock),
      detail: `${payload.totals.out_of_stock} out of stock`,
    },
    {
      kind: "kpi",
      title: "Stock value (cost)",
      value: payload.totals.stock_value_cost,
      detail: `at sale price ${payload.totals.stock_value_sale}`,
    },
    {
      kind: "table",
      title: "Stock levels",
      columns: [
        { key: "sku", label: "SKU" },
        { key: "product_name", label: "Product" },
        { key: "on_hand", label: "On hand", align: "right" },
        { key: "reorder_point", label: "Reorder at", align: "right" },
        { key: "status", label: "Status" },
        { key: "supplier_name", label: "Supplier" },
      ],
      rows: payload.rows.map((row) => ({
        sku: row.sku,
        product_name: row.product_name,
        on_hand: row.on_hand,
        reorder_point: row.reorder_point,
        status: row.needs_reorder ? "LOW" : row.on_hand <= 0 ? "OUT" : "ok",
        supplier_name: row.supplier_name ?? "-",
      })),
      note: payload.summary,
    },
  ];

  return (
    <div style={{ ...baseStyles, padding: "8px", display: "grid", gap: "10px" }}>
      {payload.rows.length === 0 ? <p style={{ color: colors.muted }}>No products match those filters.</p> : null}
      <BlockList blocks={blocks} />
    </div>
  );
}
