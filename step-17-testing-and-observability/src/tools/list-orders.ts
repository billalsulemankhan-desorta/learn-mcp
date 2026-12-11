import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listOrders, ORDERS_PAGE_SIZE, type DbConfig } from "../db/queries.js";
import { ORDERS_TABLE_URI } from "../widgets/resources";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2025-01-31.")
  .describe("A date in YYYY-MM-DD form.");

const input = z.object({
  fromDate: isoDate.optional().describe("Only orders on or after this date."),
  toDate: isoDate.optional().describe("Only orders on or before this date."),
  customer: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Match part of the customer's name (case-insensitive), such as 'Karachi'."),
  product: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Only orders containing a product whose name matches this text, such as 'Rice'."),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("The nextCursor from the previous page. Omit it for the first page."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(ORDERS_PAGE_SIZE.max)
    .optional()
    .describe(`How many orders to return (1-${ORDERS_PAGE_SIZE.max}). Defaults to ${ORDERS_PAGE_SIZE.default}.`),
});

const orderSchema = z.object({
  order_id: z.string(),
  order_date: z.string(),
  customer_name: z.string(),
  customer_city: z.string(),
  payment_method: z.string(),
  sales_rep: z.string(),
  items: z.number(),
  total: z.string(),
});

const output = z.object({
  orders: z.array(orderSchema),
  nextCursor: z.string().nullable(),
  summary: z.string(),
});

export function registerListOrders(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "list_orders",
    {
      title: "List orders",
      description:
        "Read-only. Lists the signed-in company's orders newest first, with a total per order. " +
        "Filter by date range, customer name or product name, and page with the cursor: " +
        "pass the previous response's nextCursor back as cursor. Use this when the user asks to " +
        "see, search or page through orders. It never accepts SQL.",
      inputSchema: input,
      outputSchema: output,
      // The host renders this widget with the tool result.
      _meta: { ui: { resourceUri: ORDERS_TABLE_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (options) => {
      const page = await listOrders(db, options);
      return {
        content: [{ type: "text", text: page.summary + "\n" + JSON.stringify(page.orders, null, 2) }],
        structuredContent: { orgId: db.orgId, ...page },
      };
    },
  );
}
