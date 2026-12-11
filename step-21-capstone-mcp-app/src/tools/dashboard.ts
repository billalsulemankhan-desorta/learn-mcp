import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildDashboard } from "../dashboard/build";
import { blockSchema } from "../dashboard/blocks";
import { DASHBOARD_TOOL_INTENT_IDS, intentMenu } from "../dashboard/intents";
import type { DbConfig } from "../db/inventory";
import { DASHBOARD_URI } from "../widgets/uris";

const input = z.object({
  intent: z
    .enum(DASHBOARD_TOOL_INTENT_IDS)
    .describe(
      "The user's intent, mapped to a dashboard: " + intentMenu() + ". Pick the closest one; " +
        "do not guess a different intent because a filter is missing.",
    ),
});

const output = z.object({
  intent: z.enum(DASHBOARD_TOOL_INTENT_IDS),
  title: z.string(),
  // The widget renders these; each one is a small block from the library.
  blocks: z.array(blockSchema),
});

export function registerInventoryDashboard(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "get_inventory_dashboard",
    {
      title: "Get an inventory dashboard",
      description:
        "Read-only. Builds the right dashboard for one inventory question: the intent picks which " +
        "Neon queries run, and the result is a small set of blocks (KPI cards, charts, tables) that the " +
        "dashboard widget renders. Use it for stock health, the reorder queue, the purchase-order pipeline, " +
        "stock value, movement trends and supplier performance. Do not paste the block data into your reply: " +
        "the widget shows it, and you add at most two sentences. For the row-level stock list use " +
        "get_stock_levels; for one order use get_purchase_order.",
      inputSchema: input,
      outputSchema: output,
      // The host renders this widget with the tool result.
      _meta: { ui: { resourceUri: DASHBOARD_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (options) => {
      const result = await buildDashboard(db, options);
      return {
        content: [{ type: "text", text: result.summary }],
        structuredContent: {
          intent: result.intent,
          title: result.title,
          blocks: result.blocks,
        },
      };
    },
  );
}
