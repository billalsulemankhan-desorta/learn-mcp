import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { buildDashboard } from "../dashboard/build";
import { blockSchema } from "../dashboard/blocks";
import {
  DASHBOARD_TOOL_INTENT_IDS,
  intentMenu,
} from "../dashboard/intents";
import type { DbConfig } from "../db/queries";
import { DASHBOARD_URI } from "../widgets/uris";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2025-01-31.")
  .describe("A date in YYYY-MM-DD form.");

const input = z.object({
  intent: z
    .enum(DASHBOARD_TOOL_INTENT_IDS)
    .describe(
      "The user's intent, mapped to a dashboard: " + intentMenu() + ". Pick the closest one; " +
        "do not guess a different intent because a filter is missing.",
    ),
  fromDate: isoDate.optional().describe("Only sales on or after this date."),
  toDate: isoDate.optional().describe("Only sales on or before this date."),
});

const output = z.object({
  intent: z.enum(DASHBOARD_TOOL_INTENT_IDS),
  title: z.string(),
  // The widget renders these; each one is a small block from the library.
  blocks: z.array(blockSchema),
});

export function registerSalesDashboard(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "get_sales_dashboard",
    {
      title: "Get a sales dashboard",
      description:
        "Read-only. Builds the right dashboard for one sales question: the intent picks which " +
        "Neon queries run, and the result is a small set of blocks (KPI cards, charts, tables, " +
        "a report) that the dashboard widget renders. Use it for overviews, forecasts, product " +
        "and customer rankings, city revenue, rep performance and payment methods. Do not paste " +
        "the block data into your reply: the widget shows it, and you add at most two sentences. " +
        "For individual orders use list_orders; for one exact grouping use get_sales_summary.",
      inputSchema: input,
      outputSchema: output,
      // The host renders this widget with the tool result.
      _meta: { ui: { resourceUri: DASHBOARD_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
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
