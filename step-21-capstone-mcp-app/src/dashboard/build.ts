import {
  getCompanySettings,
  getStockTotals,
  listStockLevels,
  listSuppliers,
  movementTrend,
  poPipeline,
  stockValueByCategory,
  supplierPerformance,
  type DbConfig,
  type StockLevelRow,
  type SupplierRow,
} from "../db/inventory";
import {
  amount,
  cell,
  chart,
  kpi,
  seriesFrom,
  table,
  type DashboardBlock,
} from "./blocks";
import { DASHBOARD_INTENT_TITLES, type DashboardToolIntent } from "./intents";

export interface DashboardInput {
  intent: DashboardToolIntent;
}

export interface DashboardResult {
  intent: DashboardToolIntent;
  title: string;
  blocks: DashboardBlock[];
  /** A short text version for clients that render no widget. */
  summary: string;
}

// --- pure block builders (each one is tested without a database) ------------

/** Rows from pg are unknown values; a table block only carries text/numbers. */
function cells(row: object): Record<string, string | number> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cell(value)]));
}

export interface ReorderSuggestion {
  product_id: number;
  supplier_id: number | null;
  supplier_name: string;
  sku: string;
  product_name: string;
  on_hand: number;
  reorder_point: number;
  suggested_quantity: number;
  unit_cost: string;
  line_value: string;
}

/**
 * One suggested purchase line per product at or below its reorder point:
 * at least the product's reorder quantity, and enough to get back above the
 * reorder point. Grouped by supplier, because one purchase order goes to one
 * supplier.
 */
export function reorderSuggestions(levels: StockLevelRow[]): ReorderSuggestion[] {
  return levels
    .filter((level) => level.needs_reorder)
    .map((level) => {
      const needed = Math.max(level.reorder_quantity, level.reorder_point - level.on_hand + 1);
      return {
        product_id: level.product_id,
        supplier_id: level.supplier_id,
        supplier_name: level.supplier_name ?? "(no supplier)",
        sku: level.sku,
        product_name: level.product_name,
        on_hand: level.on_hand,
        reorder_point: level.reorder_point,
        suggested_quantity: Math.max(needed, 1),
        unit_cost: level.cost_price,
        line_value: (Number(level.cost_price) * Math.max(needed, 1)).toFixed(2),
      };
    })
    .sort((a, b) =>
      a.supplier_name === b.supplier_name
        ? a.product_name.localeCompare(b.product_name)
        : a.supplier_name.localeCompare(b.supplier_name),
    );
}

export function stockHealthBlocks(
  totals: Awaited<ReturnType<typeof getStockTotals>>,
  low: StockLevelRow[],
  categories: Awaited<ReturnType<typeof stockValueByCategory>>,
  currency: string,
): DashboardBlock[] {
  return [
    kpi("Active products", String(totals.products)),
    kpi("Low stock", String(totals.low_stock), "at or below the reorder point"),
    kpi("Out of stock", String(totals.out_of_stock), "nothing on hand"),
    kpi("Stock value (cost)", `${currency} ${amount(totals.stock_value_cost)}`),
    chart("Units by category", seriesFrom(categories, "category", "units"), {
      valueLabel: "Units on hand",
    }),
    table(
      "Lowest stock first",
      [
        { key: "sku", label: "SKU" },
        { key: "product_name", label: "Product" },
        { key: "on_hand", label: "On hand", align: "right" },
        { key: "reorder_point", label: "Reorder at", align: "right" },
        { key: "supplier_name", label: "Supplier" },
      ],
      low.slice(0, 15).map(cells),
      low.length > 15 ? `Showing 15 of ${low.length} products at or below their reorder point.` : undefined,
    ),
  ];
}

export function reorderQueueBlocks(
  levels: StockLevelRow[],
  suppliers: SupplierRow[],
  currency: string,
): DashboardBlock[] {
  const suggestions = reorderSuggestions(levels);
  const bySupplier = new Map<string, number>();
  for (const suggestion of suggestions) {
    bySupplier.set(
      suggestion.supplier_name,
      (bySupplier.get(suggestion.supplier_name) ?? 0) + Number(suggestion.line_value),
    );
  }
  const supplierSeries = [...bySupplier.entries()].map(([label, value]) => ({ label, value }));
  const total = suggestions.reduce((sum, row) => sum + Number(row.line_value), 0);

  return [
    kpi("Lines to reorder", String(suggestions.length)),
    kpi("Estimated cost", `${currency} ${total.toFixed(2)}`, "at the current unit costs"),
    kpi("Suppliers involved", String(bySupplier.size)),
    chart("Estimated reorder value by supplier", supplierSeries, { valueLabel: "Cost" }),
    table(
      "Reorder suggestions",
      [
        { key: "supplier_name", label: "Supplier" },
        { key: "sku", label: "SKU" },
        { key: "product_name", label: "Product" },
        { key: "on_hand", label: "On hand", align: "right" },
        { key: "suggested_quantity", label: "Order", align: "right" },
        { key: "line_value", label: "Cost", align: "right" },
      ],
      suggestions.map(cells),
      suppliers.length === 0 ? "No suppliers yet: create one before raising a purchase order." : undefined,
    ),
  ];
}

export function poPipelineBlocks(
  pipeline: Awaited<ReturnType<typeof poPipeline>>,
  currency: string,
): DashboardBlock[] {
  const open = pipeline.filter((row) => row.status !== "received" && row.status !== "cancelled");
  const openValue = open.reduce((sum, row) => sum + Number(row.value), 0);
  const pending = pipeline.find((row) => row.status === "pending_approval");
  return [
    kpi("Open purchase orders", String(open.reduce((sum, row) => sum + row.orders, 0))),
    kpi("Open value", `${currency} ${openValue.toFixed(2)}`),
    kpi("Waiting for approval", String(pending?.orders ?? 0), "a manager approves these"),
    chart("Orders by status", pipeline.map((row) => ({ label: row.status, value: row.orders })), {
      valueLabel: "Orders",
    }),
    table(
      "Pipeline detail",
      [
        { key: "status", label: "Status" },
        { key: "orders", label: "Orders", align: "right" },
        { key: "value", label: "Value", align: "right" },
      ],
      pipeline.map(cells),
    ),
  ];
}

export function stockValueBlocks(
  categories: Awaited<ReturnType<typeof stockValueByCategory>>,
  totals: Awaited<ReturnType<typeof getStockTotals>>,
  currency: string,
): DashboardBlock[] {
  return [
    kpi("Value at cost", `${currency} ${amount(totals.stock_value_cost)}`),
    kpi("Value at sale price", `${currency} ${amount(totals.stock_value_sale)}`),
    kpi(
      "Potential margin",
      `${currency} ${(Number(totals.stock_value_sale) - Number(totals.stock_value_cost)).toFixed(2)}`,
      "if every unit sells at its sale price",
    ),
    chart("Cost value by category", seriesFrom(categories, "category", "cost_value"), {
      valueLabel: "Cost",
    }),
    table(
      "Category detail",
      [
        { key: "category", label: "Category" },
        { key: "units", label: "Units", align: "right" },
        { key: "cost_value", label: "At cost", align: "right" },
        { key: "sale_value", label: "At sale", align: "right" },
      ],
      categories.map(cells),
    ),
  ];
}

export function movementTrendBlocks(days: Awaited<ReturnType<typeof movementTrend>>): DashboardBlock[] {
  const totalIn = days.reduce((sum, day) => sum + day.units_in, 0);
  const totalOut = days.reduce((sum, day) => sum + day.units_out, 0);
  return [
    kpi("Units received", String(totalIn)),
    kpi("Units out", String(totalOut)),
    kpi("Net change", String(totalIn - totalOut)),
    chart("Units in by day", days.map((day) => ({ label: day.day.slice(5), value: day.units_in })), {
      valueLabel: "Units in",
    }),
    chart("Units out by day", days.map((day) => ({ label: day.day.slice(5), value: day.units_out })), {
      valueLabel: "Units out",
    }),
  ];
}

export function supplierPerformanceBlocks(rows: Record<string, unknown>[]): DashboardBlock[] {
  return [
    table(
      "Suppliers by received value",
      [
        { key: "supplier_name", label: "Supplier" },
        { key: "lead_time_days", label: "Lead time (days)", align: "right" },
        { key: "products", label: "Products", align: "right" },
        { key: "open_orders", label: "Open POs", align: "right" },
        { key: "received_orders", label: "Received", align: "right" },
        { key: "received_value", label: "Received value", align: "right" },
      ],
      rows.map(cells),
    ),
  ];
}

// --- the text fallback -------------------------------------------------------

/**
 * One compact line per block. The model reads this, and a client without MCP
 * Apps support still gets the numbers (the full rows are in the table blocks).
 */
export function summarizeBlocks(blocks: DashboardBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "kpi":
          return `${block.title}: ${block.value}${block.detail ? ` (${block.detail})` : ""}`;
        case "chart":
          return `${block.title}: ${block.series
            .slice(0, 6)
            .map((point) => `${point.label} ${point.value}`)
            .join(", ")}${block.series.length > 6 ? ", ..." : ""}`;
        case "table":
          return `${block.title}: ${block.rows.length} row(s) with ${block.columns
            .map((column) => column.label)
            .join(", ")}`;
        case "form":
          return `${block.title}: ${block.fields.length} field(s)`;
        case "report":
          return `${block.title}: ${block.sections.map((section) => section.heading).join(", ")}`;
      }
    })
    .join("\n");
}

// --- the tool's work: pick the queries for one intent -----------------------

export async function buildDashboard(db: DbConfig, input: DashboardInput): Promise<DashboardResult> {
  const settings = await getCompanySettings(db);
  const currency = settings.currency;
  let blocks: DashboardBlock[];

  switch (input.intent) {
    case "stock_health": {
      const [totals, low, categories] = await Promise.all([
        getStockTotals(db),
        listStockLevels(db, { lowOnly: true, limit: 50 }),
        stockValueByCategory(db),
      ]);
      blocks = stockHealthBlocks(totals, low, categories, currency);
      break;
    }
    case "reorder_queue": {
      const [levels, suppliers] = await Promise.all([
        listStockLevels(db, { lowOnly: true, limit: 100 }),
        listSuppliers(db, { limit: 100 }),
      ]);
      blocks = reorderQueueBlocks(levels, suppliers, currency);
      break;
    }
    case "po_pipeline": {
      blocks = poPipelineBlocks(await poPipeline(db), currency);
      break;
    }
    case "stock_value": {
      const [categories, totals] = await Promise.all([stockValueByCategory(db), getStockTotals(db)]);
      blocks = stockValueBlocks(categories, totals, currency);
      break;
    }
    case "movement_trend": {
      blocks = movementTrendBlocks(await movementTrend(db, 14));
      break;
    }
    case "supplier_performance": {
      blocks = supplierPerformanceBlocks(await supplierPerformance(db));
      break;
    }
  }

  const title = DASHBOARD_INTENT_TITLES[input.intent];
  return {
    intent: input.intent,
    title,
    blocks,
    summary: `${title} for your company:\n${summarizeBlocks(blocks)}`,
  };
}
