import {
  answerBusinessQuestion,
  getSalesSummary,
  type DbConfig,
  type SalesSummary,
} from "../db/queries";
import {
  amount,
  cell,
  chart,
  kpi,
  report,
  seriesFrom,
  table,
  type ChartBlock,
  type DashboardBlock,
} from "./blocks";
import {
  DASHBOARD_INTENT_TITLES,
  type DashboardToolIntent,
} from "./intents";

export interface DashboardInput {
  intent: DashboardToolIntent;
  fromDate?: string;
  toDate?: string;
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
function cells(row: Record<string, unknown>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, cell(value)]));
}

function ordersIn(rows: Record<string, unknown>[]): number {
  return rows.reduce((sum, row) => sum + Number(row.orders ?? 0), 0);
}

export function overviewBlocks(summary: SalesSummary): DashboardBlock[] {
  return [
    kpi("Total revenue", amount(summary.totalRevenue), `${summary.rowCount} group(s) returned`),
    kpi("Orders", String(ordersIn(summary.rows)), "distinct orders in those groups"),
    chart("Revenue by month", seriesFrom(summary.rows, "month", "revenue"), {
      valueLabel: "Revenue",
      note: summary.note,
    }),
  ];
}

export interface Forecast {
  /** The next month's revenue at the current run rate. */
  projected: number;
  /** The months the average is taken from (at most the last three). */
  basis: { month: string; revenue: number }[];
  /** A plain-language explanation, shown in the dashboard's report block. */
  method: string;
}

/**
 * A run-rate estimate, not a model: average the last (up to) three months.
 * It is deliberately simple and explainable, and the report block says what
 * it does not know (seasonality, one-off orders, price changes).
 */
export function forecastFrom(rows: Record<string, unknown>[]): Forecast {
  const points = rows
    .map((row) => ({ month: String(row.month ?? ""), revenue: Number(row.revenue ?? 0) }))
    .filter((point) => point.month !== "" && Number.isFinite(point.revenue));
  const basis = points.slice(-3);
  const projected =
    basis.length === 0 ? 0 : basis.reduce((sum, point) => sum + point.revenue, 0) / basis.length;
  const months = basis.map((point) => point.month).join(", ");
  return {
    projected,
    basis,
    method:
      basis.length === 0
        ? "There is no monthly revenue yet, so there is nothing to project."
        : `The estimate averages the last ${basis.length} month(s) with revenue (${months}). ` +
          "It is a run rate, not a promise: seasonality, one-off orders and price changes are not modelled.",
  };
}

export function forecastBlocks(summary: SalesSummary): DashboardBlock[] {
  const forecast = forecastFrom(summary.rows);
  const history = seriesFrom(summary.rows, "month", "revenue");
  const series: ChartBlock["series"] = [
    ...history,
    { label: "next month (estimate)", value: Number(forecast.projected.toFixed(2)), estimated: true },
  ];
  const last = history[history.length - 1]?.value ?? 0;
  const previous = history[history.length - 2]?.value ?? 0;
  const change = previous > 0 ? ((last - previous) / previous) * 100 : 0;

  return [
    kpi(
      "Next month (run rate)",
      amount(forecast.projected),
      forecast.basis.length ? `average of ${forecast.basis.length} month(s)` : "no history yet",
    ),
    kpi(
      "Last month",
      amount(last),
      previous > 0 ? `${change >= 0 ? "+" : ""}${change.toFixed(1)}% vs the month before` : "no earlier month to compare",
    ),
    chart("Revenue by month, with the estimate", series, {
      valueLabel: "Revenue",
      note: "The outlined bar is an estimate, not an order.",
    }),
    report("How this forecast is made", [
      { heading: "Method", lines: [forecast.method] },
      {
        heading: "What it cannot see",
        lines: [
          "New customers or a lost big account.",
          "A price change, because order lines keep the price at sale time.",
          "The rest of this month, unless the orders already exist.",
        ],
      },
      {
        heading: "What to do with it",
        lines: ["Treat it as a starting number for a review, and check it against your sales target."],
      },
    ]),
  ];
}

export function topProductsBlocks(summary: SalesSummary): DashboardBlock[] {
  return [
    chart("Revenue by product", seriesFrom(summary.rows, "product_name", "revenue"), {
      valueLabel: "Revenue",
      note: summary.note,
    }),
    table(
      "Product detail",
      [
        { key: "product_name", label: "Product" },
        { key: "category_name", label: "Category" },
        { key: "units_sold", label: "Units", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
      ],
      summary.rows.map(cells),
    ),
  ];
}

export function bestCustomerBlocks(summary: SalesSummary): DashboardBlock[] {
  return [
    table(
      "Customers by total spend",
      [
        { key: "customer_name", label: "Customer" },
        { key: "customer_city", label: "City" },
        { key: "orders", label: "Orders", align: "right" },
        { key: "total_spend", label: "Spend", align: "right" },
      ],
      summary.rows.map(cells),
      summary.note,
    ),
  ];
}

export function revenueByCityBlocks(rows: Record<string, unknown>[]): DashboardBlock[] {
  return [
    chart("Revenue by city", seriesFrom(rows, "customer_city", "revenue"), {
      valueLabel: "Revenue",
    }),
    table(
      "City detail",
      [
        { key: "customer_city", label: "City" },
        { key: "orders", label: "Orders", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
      ],
      rows.map(cells),
    ),
  ];
}

export function salesRepBlocks(rows: Record<string, unknown>[]): DashboardBlock[] {
  return [
    table(
      "Sales reps by revenue",
      [
        { key: "sales_rep", label: "Sales rep" },
        { key: "orders", label: "Orders", align: "right" },
        { key: "revenue", label: "Revenue", align: "right" },
      ],
      rows.map(cells),
    ),
  ];
}

export function paymentMethodBlocks(rows: Record<string, unknown>[]): DashboardBlock[] {
  const note = rows
    .map((row) => `${String(row.payment_method)}: ${String(row.orders)} order(s)`)
    .join(", ");
  return [
    chart("Revenue by payment method", seriesFrom(rows, "payment_method", "revenue"), {
      valueLabel: "Revenue",
      note: note || undefined,
    }),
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
            .map((point) => `${point.label} ${point.value.toFixed(2)}${point.estimated ? " (est.)" : ""}`)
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
  const range = { fromDate: input.fromDate, toDate: input.toDate };
  let blocks: DashboardBlock[];

  switch (input.intent) {
    case "sales_overview": {
      const summary = await getSalesSummary(db, { groupBy: "month", ...range });
      blocks = overviewBlocks(summary);
      break;
    }
    case "sales_forecast": {
      const summary = await getSalesSummary(db, { groupBy: "month", ...range });
      blocks = forecastBlocks(summary);
      break;
    }
    case "top_products": {
      const summary = await getSalesSummary(db, { groupBy: "product", ...range });
      blocks = topProductsBlocks(summary);
      break;
    }
    case "best_customers": {
      const summary = await getSalesSummary(db, { groupBy: "customer", ...range });
      blocks = bestCustomerBlocks(summary);
      break;
    }
    case "revenue_by_city": {
      const result = await answerBusinessQuestion(db, "orders_by_city", range);
      blocks = revenueByCityBlocks(result.rows as Record<string, unknown>[]);
      break;
    }
    case "sales_rep_performance": {
      const result = await answerBusinessQuestion(db, "sales_rep_performance", range);
      blocks = salesRepBlocks(result.rows as Record<string, unknown>[]);
      break;
    }
    case "payment_methods": {
      const result = await answerBusinessQuestion(db, "payment_method_split", range);
      blocks = paymentMethodBlocks(result.rows as Record<string, unknown>[]);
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
