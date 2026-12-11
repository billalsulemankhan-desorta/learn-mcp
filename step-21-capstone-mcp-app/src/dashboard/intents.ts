import {
  DASHBOARD_URI,
  IMPORT_STATUS_URI,
  PO_CARD_URI,
  PO_DRAFT_URI,
  REORDER_FORM_URI,
  STOCK_TABLE_URI,
} from "../widgets/uris";
import type { BlockKind } from "./blocks";

/**
 * The intent catalog: the bridge between what a user says and what the model
 * should call.
 *
 * It is the single source the tool descriptions, the weekly-reorder-review
 * skill, the eval set and the tests all read, so adding an intent updates
 * every place at once. Each entry names the tool(s) to call and the widget(s)
 * that render the answer; the dashboard's own intents also name the block
 * kinds get_inventory_dashboard composes.
 */
export interface IntentSpec {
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
  stock_health: {
    example: "How is our stock looking?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart", "table"],
  },
  reorder_queue: {
    example: "What do we need to reorder this week?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart", "table"],
    skill: "weekly-reorder-review",
  },
  po_pipeline: {
    example: "What purchase orders are open and what are they worth?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart", "table"],
  },
  stock_value: {
    example: "How much stock value do we hold, by category?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart", "table"],
  },
  movement_trend: {
    example: "How much stock moved in and out in the last two weeks?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["kpi", "chart"],
  },
  supplier_performance: {
    example: "Which supplier do we buy the most from?",
    tools: ["get_inventory_dashboard"],
    widgets: [DASHBOARD_URI],
    blocks: ["table"],
    skill: "weekly-reorder-review",
  },
  stock_list: {
    example: "Show me the stock levels for rice.",
    tools: ["get_stock_levels"],
    widgets: [STOCK_TABLE_URI],
    blocks: [],
  },
  reorder_suggestions: {
    example: "What should I reorder from Karachi Wholesale?",
    tools: ["get_reorder_suggestions"],
    widgets: [REORDER_FORM_URI],
    blocks: [],
    skill: "weekly-reorder-review",
  },
  purchase_order_card: {
    example: "Show me purchase order PO-2026-0001.",
    tools: ["get_purchase_order"],
    widgets: [PO_CARD_URI],
    blocks: [],
  },
  po_draft: {
    example: "What is in my purchase-order draft?",
    tools: ["view_po_draft"],
    widgets: [PO_DRAFT_URI],
    blocks: [],
  },
  import_status: {
    example: "Did my supplier price list import finish?",
    tools: ["get_import_status"],
    widgets: [IMPORT_STATUS_URI],
    blocks: [],
  },
} as const satisfies Record<string, IntentSpec>;

export type IntentId = keyof typeof INTENT_CATALOG;

export const INTENT_IDS = Object.keys(INTENT_CATALOG) as [IntentId, ...IntentId[]];

/** The intents get_inventory_dashboard itself renders. */
export const DASHBOARD_TOOL_INTENT_IDS = [
  "stock_health",
  "reorder_queue",
  "po_pipeline",
  "stock_value",
  "movement_trend",
  "supplier_performance",
] as const;

export type DashboardToolIntent = (typeof DASHBOARD_TOOL_INTENT_IDS)[number];

/** Short titles for the dashboard widget's heading. */
export const DASHBOARD_INTENT_TITLES: Record<DashboardToolIntent, string> = {
  stock_health: "Stock health",
  reorder_queue: "Reorder queue",
  po_pipeline: "Purchase-order pipeline",
  stock_value: "Stock value",
  movement_trend: "Stock movement",
  supplier_performance: "Supplier performance",
};

/** One line per intent, for the tool description: the model reads this. */
export function intentMenu(): string {
  return DASHBOARD_TOOL_INTENT_IDS.map(
    (id) => `${id} ("${INTENT_CATALOG[id].example}")`,
  ).join(", ");
}
