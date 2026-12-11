import { describe, expect, it } from "vitest";
import { INTENT_CATALOG } from "../../src/dashboard/intents";
import { amount, cell } from "../../src/dashboard/blocks";
import {
  movementTrendBlocks,
  poPipelineBlocks,
  reorderQueueBlocks,
  reorderSuggestions,
  stockHealthBlocks,
  stockValueBlocks,
  summarizeBlocks,
  supplierPerformanceBlocks,
} from "../../src/dashboard/build";
import type {
  CategoryValue,
  MovementDay,
  PipelineRow,
  StockLevelRow,
  StockTotals,
  SupplierRow,
} from "../../src/db/inventory";

const level = (overrides: Partial<StockLevelRow>): StockLevelRow => ({
  product_id: 1,
  sku: "RICE-5KG",
  product_name: "Basmati Rice 5kg",
  category: "Grains",
  unit: "bag",
  reorder_point: 20,
  reorder_quantity: 40,
  on_hand: 4,
  needs_reorder: true,
  cost_price: "1650.00",
  supplier_id: 1,
  supplier_name: "Karachi Wholesale",
  ...overrides,
});

const totals: StockTotals = {
  products: 10,
  low_stock: 2,
  out_of_stock: 1,
  stock_value_cost: "12345.00",
  stock_value_sale: "15000.00",
};

const categories: CategoryValue[] = [
  { category: "Grains", units: 50, cost_value: "8000.00", sale_value: "10000.00" },
  { category: "Grocery", units: 10, cost_value: "4345.00", sale_value: "5000.00" },
];

const suppliers: SupplierRow[] = [
  {
    supplier_id: 1,
    supplier_name: "Karachi Wholesale",
    email: "",
    phone: "",
    lead_time_days: 5,
    payment_terms: "Net 30",
    notes: "",
    product_count: 3,
    open_po_count: 1,
  },
];

const pipeline: PipelineRow[] = [
  { status: "pending_approval", orders: 1, value: "100.00" },
  { status: "received", orders: 2, value: "200.00" },
];

const days: MovementDay[] = [
  { day: "2026-12-01", units_in: 10, units_out: 4 },
  { day: "2026-12-02", units_in: 0, units_out: 6 },
];

describe("the block helpers", () => {
  it("formats money values that came back as strings", () => {
    expect(amount("123.4")).toBe("123.40");
    expect(amount(5)).toBe("5.00");
    expect(amount(null)).toBe("0.00");
  });

  it("turns unknown row values into safe cells", () => {
    expect(cell("Karachi")).toBe("Karachi");
    expect(cell(3)).toBe(3);
    expect(cell(null)).toBe("-");
    expect(cell(true)).toBe("yes");
    expect(cell({ a: 1 })).toBe('{"a":1}');
  });
});

describe("reorder suggestions", () => {
  it("suggests at least the reorder quantity, enough to pass the reorder point", () => {
    const rows = reorderSuggestions([level({})]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      product_id: 1,
      supplier_name: "Karachi Wholesale",
      suggested_quantity: 40,
      line_value: "66000.00",
    });
  });

  it("uses the gap to the reorder point when it is larger than the reorder quantity", () => {
    const rows = reorderSuggestions([level({ reorder_quantity: 2, on_hand: 0, reorder_point: 10 })]);
    expect(rows[0].suggested_quantity).toBe(11);
  });

  it("skips products that are not low", () => {
    expect(reorderSuggestions([level({ needs_reorder: false })])).toEqual([]);
  });
});

describe("the dashboard blocks", () => {
  it("maps every dashboard intent to the block kinds the catalog promises", () => {
    const byIntent = {
      stock_health: stockHealthBlocks(totals, [level({})], categories, "PKR"),
      reorder_queue: reorderQueueBlocks([level({})], suppliers, "PKR"),
      po_pipeline: poPipelineBlocks(pipeline, "PKR"),
      stock_value: stockValueBlocks(categories, totals, "PKR"),
      movement_trend: movementTrendBlocks(days),
      supplier_performance: supplierPerformanceBlocks([]),
    };
    for (const [intent, blocks] of Object.entries(byIntent)) {
      const kinds = [...new Set(blocks.map((block) => block.kind))];
      expect(kinds, intent).toEqual(INTENT_CATALOG[intent as keyof typeof INTENT_CATALOG].blocks);
    }
  });

  it("puts the company totals in KPI cards", () => {
    const blocks = stockHealthBlocks(totals, [], categories, "PKR");
    expect(blocks[0]).toMatchObject({ kind: "kpi", title: "Active products", value: "10" });
    expect(blocks[3]).toMatchObject({ kind: "kpi", value: "PKR 12345.00" });
    const chart = blocks.find((block) => block.kind === "chart");
    expect(chart?.kind).toBe("chart");
    if (chart?.kind === "chart") expect(chart.series).toHaveLength(2);
  });

  it("keeps table rows to the column keys it declares", () => {
    const table = poPipelineBlocks(pipeline, "PKR").find((block) => block.kind === "table");
    expect(table?.kind).toBe("table");
    if (table?.kind === "table") {
      const keys = table.columns.map((column) => column.key);
      for (const row of table.rows) {
        expect(Object.keys(row).sort()).toEqual([...keys].sort());
      }
    }
  });

  it("summarizes blocks as compact text for clients without widgets", () => {
    const text = summarizeBlocks(stockHealthBlocks(totals, [], categories, "PKR"));
    expect(text).toContain("Active products: 10");
    expect(text).toContain("Units by category:");
  });
});
