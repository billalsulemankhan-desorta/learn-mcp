import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { answerBusinessQuestion, BUSINESS_QUESTIONS, type DbConfig } from "../db/queries.js";

const input = z.object({
  question: z
    .enum(BUSINESS_QUESTIONS)
    .describe(
      "Which business question to answer. Fixed, parameterized queries only (no raw SQL). " +
        "Options: monthly_revenue, top_products, best_customers, orders_by_city, category_revenue, " +
        "sales_rep_performance, payment_method_split, average_order_value, recent_orders, price_changes_over_time.",
    ),
});

export function registerAnswerBusinessQuestion(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "answer_business_question",
    {
      title: "Answer a sales business question",
      description:
        "Read-only. Answers one of a fixed set of named sales questions using parameterized SQL " +
        "scoped to the signed-in company (org_id). Use this for totals, rankings, and trends such as " +
        "monthly revenue, top products, or best customers. Never accepts raw SQL from the model.",
      inputSchema: input,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const result = await answerBusinessQuestion(db, question);
      const header = `${result.label} (org: ${db.orgId}, ${result.rows.length} row(s))`;
      return {
        content: [{ type: "text", text: header + "\n" + JSON.stringify(result.rows, null, 2) }],
        structuredContent: { orgId: db.orgId, ...result },
      };
    },
  );
}
