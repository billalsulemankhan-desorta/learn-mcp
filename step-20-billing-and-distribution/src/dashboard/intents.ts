import {
  DASHBOARD_URI,
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  ORDERS_TABLE_URI,
  SALES_REPORT_URI,
} from "../widgets/uris";
import type { BlockKind } from "./blocks";

/**
 * The intent catalog: the bridge between what a user says and what the model
 * should call.
 *
 * It is the single source the tool description, the monthly-sales-review
 * skill, the eval set and the tests all read, so adding an intent updates
 * every place at once. Each entry names the tool(s) to call and the widget(s)
 * that render the answer; the dashboard's own intents also name the block
 * kinds get_sales_dashboard composes.
 */
export interface DashboardIntentSpec {
  /** A realistic thing a user says, used in tool descriptions and evals. */
  example: string;
  /** The tool the model should call first for this intent. */
  tools: string[];
  /** The widget resource(s) those tools render. */
  widgets: string[];
  /** Block kinds the dashboard composes (empty when a dedicated widget renders it). */
  blocks: BlockKind[];
  /** The skill that wraps this intent in a bigger procedure, if any. */
  skill?: string;
}

export const INTENT_CATALOG = {
  sales_overview: {
    example: "How are our sales doing this month?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart"],
    skill: "monthly-sales-review",
  },
  sales_forecast: {
    example: "What are we likely to sell next month?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart", "report"],
  },
  top_products: {
    example: "Which products bring in the most revenue?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["chart", "table"],
    skill: "monthly-sales-review",
  },
  best_customers: {
    example: "Who are our best customers?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["table"],
    skill: "monthly-sales-review",
  },
  revenue_by_city: {
    example: "Where are our customers buying from?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["chart", "table"],
  },
  sales_rep_performance: {
    example: "Which sales rep is doing best?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["table"],
  },
  payment_methods: {
    example: "How do customers pay us?",
    tools: ["get_sales_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["chart"],
  },
  recent_orders: {
    example: "Show me the latest orders.",
    tools: ["list_orders"],
    widgets: [ORDERS_TABLE_URI],
    blocks: [],
  },
  draft_order: {
    example: "What is in my draft order?",
    tools: ["view_draft"],
    widgets: [DRAFT_ORDER_URI],
    blocks: [],
  },
  import_status: {
    example: "Did my last import finish?",
    tools: ["get_import_status"],
    widgets: [IMPORT_STATUS_URI],
    blocks: [],
  },
  report_status: {
    example: "What is the status of my year-end report?",
    tools: ["get_report_status"],
    widgets: [SALES_REPORT_URI],
    blocks: [],
  },
} as const satisfies Record<string, DashboardIntentSpec>;

export type DashboardIntentId = keyof typeof INTENT_CATALOG;

export const DASHBOARD_INTENT_IDS = Object.keys(INTENT_CATALOG) as [
  DashboardIntentId,
  ...DashboardIntentId[],
];

/**
 * The intents get_sales_dashboard itself renders. The others belong to a
 * dedicated tool (list_orders, view_draft, get_import_status,
 * get_report_status) with a widget of its own.
 */
export const DASHBOARD_TOOL_INTENT_IDS = [
  "sales_overview",
  "sales_forecast",
  "top_products",
  "best_customers",
  "revenue_by_city",
  "sales_rep_performance",
  "payment_methods",
] as const;

export type DashboardToolIntent = (typeof DASHBOARD_TOOL_INTENT_IDS)[number];

/** Short titles for the dashboard widget's heading. */
export const DASHBOARD_INTENT_TITLES: Record<DashboardToolIntent, string> = {
  sales_overview: "Sales overview",
  sales_forecast: "Sales forecast",
  top_products: "Top products",
  best_customers: "Best customers",
  revenue_by_city: "Revenue by city",
  sales_rep_performance: "Sales rep performance",
  payment_methods: "Payment methods",
};

/** One line per intent, for the tool description: the model reads this. */
export function intentMenu(): string {
  return DASHBOARD_TOOL_INTENT_IDS.map(
    (id) => `${id} ("${INTENT_CATALOG[id].example}")`,
  ).join(", ");
}
