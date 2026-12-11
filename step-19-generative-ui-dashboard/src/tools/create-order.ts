import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BusinessInputError,
  createOrder,
  PAYMENT_METHODS,
  type DbConfig,
} from "../db/queries.js";
import { flushEventOutbox, type EventQueue } from "../events/consumer";
import { tenantEnvelope, type TenantContext } from "../tenant";
import { requireScope } from "../security/scopes";
import { untrusted } from "../security/untrusted";
import { ORDER_FORM_URI } from "../widgets/resources";

export interface CreateOrderDeps {
  tenant: TenantContext;
  /** Absent in unit tests: the order still succeeds, the outbox just waits. */
  eventQueue?: EventQueue;
}

const input = z.object({
  orderDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2025-01-31.")
    .describe("The order date in YYYY-MM-DD form."),
  customerEmail: z
    .email()
    .describe("The email of a customer that already exists in the signed-in company."),
  paymentMethod: z.enum(PAYMENT_METHODS).describe("How the order was paid."),
  salesRep: z.string().trim().min(1).max(80).describe("The sales rep who took the order."),
  items: z
    .array(
      z.object({
        productName: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe("The exact product name from the catalog."),
        quantity: z.number().int().min(1).max(10_000).describe("How many units were sold."),
      }),
    )
    .min(1)
    .max(20)
    .describe("Order lines. Each product may appear once; merge duplicate lines yourself."),
});

const output = z.object({
  order_id: z.string(),
  order_date: z.string(),
  customer_name: z.string(),
  payment_method: z.enum(PAYMENT_METHODS),
  total: z.string(),
  items: z.array(
    z.object({
      product_name: z.string(),
      quantity: z.number(),
      unit_price: z.string(),
      line_total: z.string(),
    }),
  ),
});

export function registerCreateOrder(server: McpServer, db: DbConfig, deps: CreateOrderDeps): void {
  server.registerTool(
    "create_order",
    {
      title: "Create an order",
      description:
        "Writes a new order for the signed-in company. Validates the customer and every product, " +
        "copies each product's current catalog price into the order line (so later price changes " +
        "do not rewrite history), and inserts the order and its lines in one transaction: either " +
        "all of it is saved or none of it. Use list_orders or get_sales_summary first to find real " +
        "customer and product names.",
      inputSchema: input,
      outputSchema: output,
      // The host renders this form with the tool result.
      _meta: { ui: { resourceUri: ORDER_FORM_URI } },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (order) => {
      // Least privilege: writing a sale needs more than reading one.
      const allowed = requireScope(deps.tenant, "create_order", "sales:write");
      if (!allowed.ok) return allowed.result;

      try {
        const created = await createOrder(db, order);
        // After the commit: hand the outbox to the queue. A failed send leaves
        // the event in the outbox, so it is retried on the next write.
        await flushEventOutbox(deps.eventQueue, db, tenantEnvelope(deps.tenant));
        return {
          content: [
            {
              type: "text",
              text:
                // The customer name is data from the database, marked as untrusted.
                `Created order ${created.order_id} for ${untrusted(created.customer_name, "customer name")} on ${created.order_date}. ` +
                `Total: ${created.total}.\n` + JSON.stringify(created.items, null, 2),
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        if (err instanceof BusinessInputError) {
          // Recoverable: tell the model exactly what to fix, not a stack trace.
          return { isError: true, content: [{ type: "text", text: err.message }] };
        }
        throw err;
      }
    },
  );
}
