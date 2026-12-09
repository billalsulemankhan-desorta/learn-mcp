import { describe, expect, it } from "vitest";
import { computeReportTotals, type ReportLine } from "../../src/reports/reports";

const lines: ReportLine[] = [
  { order_id: "O-1", order_date: "2025-01-10", product_name: "Rice", customer_name: "Karachi Foods", quantity: 2, revenue: 200 },
  { order_id: "O-1", order_date: "2025-01-10", product_name: "Tea", customer_name: "Karachi Foods", quantity: 1, revenue: 100 },
  { order_id: "O-2", order_date: "2025-02-05", product_name: "Rice", customer_name: "Lahore Mart", quantity: 5, revenue: 500 },
];

describe("year-end report summary", () => {
  it("totals revenue, distinct orders and the ranked lists", () => {
    const summary = computeReportTotals(lines, 2025);
    expect(summary.year).toBe(2025);
    expect(summary.totalRevenue).toBe("800.00");
    expect(summary.totalOrders).toBe(2);
    expect(summary.byMonth).toEqual([
      { month: "2025-01", revenue: "300.00", orders: 1 },
      { month: "2025-02", revenue: "500.00", orders: 1 },
    ]);
    expect(summary.topProducts[0]).toEqual({ product_name: "Rice", revenue: "700.00" });
    expect(summary.topCustomers[0]).toEqual({ customer_name: "Lahore Mart", revenue: "500.00" });
  });

  it("handles a year with no sales", () => {
    const summary = computeReportTotals([], 2024);
    expect(summary).toMatchObject({
      totalRevenue: "0.00",
      totalOrders: 0,
      byMonth: [],
      topProducts: [],
      topCustomers: [],
    });
  });
});
