import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  getSalesSummary,
  SUMMARY_GROUP_BYS,
  type DbConfig,
} from "../db/queries.js";
import { SALES_CHART_URI } from "../widgets/resources";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2025-01-31.")
  .describe("A date in YYYY-MM-DD form.");

const input = z.object({
  groupBy: z
    .enum(SUMMARY_GROUP_BYS)
    .describe("What to total by: 'month', 'product' or 'customer'."),
  fromDate: isoDate.optional().describe("Only orders on or after this date."),
  toDate: isoDate.optional().describe("Only orders on or before this date."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe("How many groups to return (1-50). Defaults to 10."),
});

const output = z.object({
  groupBy: z.enum(SUMMARY_GROUP_BYS),
  fromDate: z.string().nullable(),
  toDate: z.string().nullable(),
  rows: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number(),
  totalRevenue: z.string(),
  note: z.string(),
});

export function registerGetSalesSummary(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "get_sales_summary",
    {
      title: "Get a sales summary",
      description:
        "Read-only. Totals for the signed-in company by month, product or customer, optionally " +
        "within a date range. Returns a small ranked page plus the overall revenue, never a whole " +
        "table, so it fits the model's context. Use it when the user asks for a summary or trend " +
        "rather than a list of individual orders.",
      inputSchema: input,
      outputSchema: output,
      // The host renders this widget with the tool result.
      _meta: { ui: { resourceUri: SALES_CHART_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (options) => {
      const summary = await getSalesSummary(db, options);
      const text =
        `Summary by ${summary.groupBy}` +
        (summary.fromDate ? ` from ${summary.fromDate}` : "") +
        (summary.toDate ? ` to ${summary.toDate}` : "") +
        `: ${summary.rowCount} group(s), total revenue ${summary.totalRevenue}.\n` +
        JSON.stringify(summary.rows, null, 2);
      return {
        content: [{ type: "text", text }],
        structuredContent: { orgId: db.orgId, ...summary },
      };
    },
  );
}
