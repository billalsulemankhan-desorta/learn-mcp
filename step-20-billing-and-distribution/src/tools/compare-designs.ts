import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { compareDesigns, COMPARE_QUESTIONS, type DbConfig } from "../db/queries.js";

const input = z.object({
  question: z
    .enum(["customer_city", "product_category", "monthly_revenue"])
    .describe(
      "Which comparison to run. 'customer_city' shows an update anomaly (conflicting cities). " +
        "'product_category' shows duplication/single-source-of-truth. 'monthly_revenue' shows how " +
        "bundled 1NF-violating rows get dropped by naive queries.",
    ),
});

export function registerCompareDesigns(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "compare_designs",
    {
      title: "Compare flat vs normalized design",
      description:
        "Read-only. Runs the same business question against the messy staging.flat_sales table and the " +
        "normalized sales.* tables, then reports the differences and anomalies (update/insert/delete/1NF). " +
        "Use this to explain WHY normalization matters. Never accepts raw SQL from the model.",
      inputSchema: input,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const result = await compareDesigns(db, question);
      const text = [
        `# ${result.question}`,
        "",
        "## Flat (staging.flat_sales)",
        result.flat.description,
        `Rows: ${result.flat.rowCount}`,
        JSON.stringify(result.flat.rows, null, 2),
        "Anomalies:",
        ...result.flat.anomalies.map((a) => `- ${a}`),
        "",
        "## Normalized (sales.* , org-scoped)",
        result.normalized.description,
        `Rows: ${result.normalized.rowCount}`,
        JSON.stringify(result.normalized.rows, null, 2),
        "Notes:",
        ...result.normalized.notes.map((n) => `- ${n}`),
      ].join("\n");

      return {
        content: [{ type: "text", text }],
        structuredContent: { orgId: db.orgId, ...result },
      };
    },
  );
}
