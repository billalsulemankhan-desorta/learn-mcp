import { describe, expect, it } from "vitest";
import type { SalesSummary } from "../../src/db/queries";
import { INTENT_CATALOG } from "../../src/dashboard/intents";
import { amount, cell } from "../../src/dashboard/blocks";
import {
  bestCustomerBlocks,
  forecastBlocks,
  forecastFrom,
  overviewBlocks,
  paymentMethodBlocks,
  revenueByCityBlocks,
  salesRepBlocks,
  summarizeBlocks,
  topProductsBlocks,
} from "../../src/dashboard/build";

const monthly: SalesSummary = {
  groupBy: "month",
  fromDate: null,
  toDate: null,
  rows: [
    { month: "2025-01", revenue: "100.00", orders: 2 },
    { month: "2025-02", revenue: "200.00", orders: 3 },
    { month: "2025-03", revenue: "300.00", orders: 4 },
  ],
  rowCount: 3,
  totalRevenue: "600.00",
  note: "Totals by month for your company only.",
};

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

describe("the dashboard blocks", () => {
  it("puts the revenue total and order count in KPI cards", () => {
    const blocks = overviewBlocks(monthly);
    expect(blocks[0]).toMatchObject({ kind: "kpi", title: "Total revenue", value: "600.00" });
    expect(blocks[1]).toMatchObject({ kind: "kpi", title: "Orders", value: "9" });
    const chart = blocks[2];
    expect(chart.kind).toBe("chart");
    if (chart.kind === "chart") expect(chart.series).toHaveLength(3);
  });

  it("averages the last three months for the forecast", () => {
    expect(forecastFrom(monthly.rows).projected).toBe(200);
    const four = [...monthly.rows, { month: "2025-04", revenue: "400.00", orders: 5 }];
    expect(forecastFrom(four).projected).toBe(300);
    expect(forecastFrom(four).basis.map((point) => point.month)).toEqual([
      "2025-02",
      "2025-03",
      "2025-04",
    ]);
  });

  it("says there is nothing to project without history", () => {
    const forecast = forecastFrom([]);
    expect(forecast.projected).toBe(0);
    expect(forecast.method).toContain("nothing to project");
  });

  it("draws the estimate as the last, marked bar", () => {
    const chart = forecastBlocks(monthly).find((block) => block.kind === "chart");
    expect(chart?.kind).toBe("chart");
    if (chart?.kind === "chart") {
      expect(chart.series.at(-1)).toMatchObject({ label: "next month (estimate)", estimated: true });
    }
  });

  it("maps every dashboard intent to the block kinds the catalog promises", () => {
    const empty: SalesSummary = { ...monthly, rows: [], rowCount: 0, totalRevenue: "0.00" };
    const byIntent = {
      sales_overview: overviewBlocks(empty),
      sales_forecast: forecastBlocks(empty),
      top_products: topProductsBlocks(empty),
      best_customers: bestCustomerBlocks(empty),
      revenue_by_city: revenueByCityBlocks([]),
      sales_rep_performance: salesRepBlocks([]),
      payment_methods: paymentMethodBlocks([]),
    };
    for (const [intent, blocks] of Object.entries(byIntent)) {
      const kinds = [...new Set(blocks.map((block) => block.kind))];
      expect(kinds, intent).toEqual(INTENT_CATALOG[intent as keyof typeof INTENT_CATALOG].blocks);
    }
  });

  it("keeps table rows to the column keys it declares", () => {
    const table = bestCustomerBlocks({
      ...monthly,
      groupBy: "customer",
      rows: [{ customer_name: "Karachi Foods", customer_city: "Karachi", orders: 2, total_spend: "900.00" }],
    })[0];
    expect(table.kind).toBe("table");
    if (table.kind === "table") {
      const keys = table.columns.map((column) => column.key);
      for (const row of table.rows) {
        expect(Object.keys(row).sort()).toEqual([...keys].sort());
      }
    }
  });

  it("summarizes blocks as compact text for clients without widgets", () => {
    const text = summarizeBlocks(overviewBlocks(monthly));
    expect(text).toContain("Total revenue: 600.00");
    expect(text).toContain("Revenue by month:");
  });
});
