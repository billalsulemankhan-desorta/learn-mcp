import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BusinessInputError,
  getStockTotals,
  listStockLevels,
  MOVEMENT_TYPES,
  recordStockMovement,
  type DbConfig,
  type MovementType,
} from "../db/inventory";
import type { WriteLimitCheck } from "../durable/user-state-client";
import { isManager, type TenantContext } from "../tenant";
import { STOCK_TABLE_URI } from "../widgets/uris";

export interface StockToolDeps {
  db: DbConfig;
  tenant: TenantContext;
  checkWriteLimit: WriteLimitCheck;
}

const stockRowSchema = z.object({
  product_id: z.number(),
  sku: z.string(),
  product_name: z.string(),
  category: z.string(),
  unit: z.string(),
  reorder_point: z.number(),
  reorder_quantity: z.number(),
  on_hand: z.number(),
  needs_reorder: z.boolean(),
  cost_price: z.string(),
  supplier_id: z.number().nullable(),
  supplier_name: z.string().nullable(),
});

/** An adjustment rewrites the ledger's truth, so it needs a manager. A count is an honest shelf count, which staff do. */
export function movementNeedsManager(type: MovementType): boolean {
  return type === "adjustment";
}

export function registerStockTools(server: McpServer, deps: StockToolDeps): void {
  const { db, tenant } = deps;

  server.registerTool(
    "get_stock_levels",
    {
      title: "Get stock levels",
      description:
        "Read-only. Shows the signed-in company's stock table: every active product with on-hand units, " +
        "reorder point, low-stock flag, supplier and cost. Filter to low stock, search by name or SKU, or " +
        "pick a supplier. Use it whenever the user wants to see or check stock; the host renders the stock " +
        "table screen. For a valuation or trend instead, use get_inventory_dashboard.",
      inputSchema: z.object({
        lowOnly: z.boolean().optional().describe("Only products at or below their reorder point."),
        search: z.string().trim().min(1).max(100).optional().describe("Part of a product name or SKU."),
        supplierId: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(100).optional().describe("How many rows (default 50)."),
      }),
      outputSchema: z.object({
        rows: z.array(stockRowSchema),
        totals: z.object({
          products: z.number(),
          low_stock: z.number(),
          out_of_stock: z.number(),
          stock_value_cost: z.string(),
          stock_value_sale: z.string(),
        }),
        summary: z.string(),
      }),
      _meta: { ui: { resourceUri: STOCK_TABLE_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (options) => {
      const [rows, totals] = await Promise.all([
        listStockLevels(db, options),
        getStockTotals(db),
      ]);
      const low = rows.filter((row) => row.needs_reorder).length;
      const summary =
        `${rows.length} product(s) shown, ${low} low. Company-wide: ${totals.products} active product(s), ` +
        `${totals.low_stock} at or below the reorder point, ${totals.out_of_stock} out of stock, ` +
        `stock value ${totals.stock_value_cost} at cost.`;
      return {
        content: [
          {
            type: "text",
            text:
              summary +
              "\n" +
              rows
                .map(
                  (row) =>
                    `- ${row.sku} ${row.product_name}: ${row.on_hand} on hand (reorder at ${row.reorder_point})` +
                    (row.needs_reorder ? " [LOW]" : ""),
                )
                .join("\n"),
          },
        ],
        structuredContent: { rows, totals, summary },
      };
    },
  );

  server.registerTool(
    "record_stock_movement",
    {
      title: "Record a stock movement",
      description:
        "Appends one stock movement to the company's ledger (a sale, a delivery received, a return, damage, " +
        "a stock count or an adjustment) and returns the new on-hand level. Quantity is signed by the type: " +
        "receive/return are positive, sale/damage negative, adjustment/count either. Staff may record deliveries, " +
        "sales, returns, damage and counts; an adjustment needs a manager. It refuses a movement that would take " +
        "stock below zero and says the current level.",
      inputSchema: z.object({
        productId: z.number().int().positive().describe("From list_products or get_stock_levels."),
        movementType: z.enum(MOVEMENT_TYPES),
        quantity: z
          .number()
          .int()
          .min(-1_000_000)
          .max(1_000_000)
          .describe("Signed: + adds stock, - removes it."),
        reason: z.string().trim().max(500).optional().describe("A short note, such as 'delivery from supplier'."),
        reference: z.string().trim().max(120).optional().describe("A PO id, invoice number or import id."),
      }),
      outputSchema: z.object({
        movement_id: z.string(),
        product_id: z.number(),
        sku: z.string(),
        product_name: z.string(),
        movement_type: z.enum(MOVEMENT_TYPES),
        quantity: z.number(),
        on_hand_before: z.number(),
        on_hand_after: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ productId, movementType, quantity, reason, reference }) => {
      if (movementNeedsManager(movementType) && !isManager(tenant.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                `Forbidden (403): an "${movementType}" movement rewrites the ledger and requires the manager role. ` +
                `You are "${tenant.role}" in this company. Staff can record receive, sale, return, damage and count.`,
            },
          ],
        };
      }

      const limited = await deps.checkWriteLimit();
      if (limited) return limited;

      try {
        const movement = await recordStockMovement(db, {
          productId,
          movementType,
          quantity,
          reason,
          reference,
          userId: tenant.userId,
        });
        return {
          content: [
            {
              type: "text",
              text:
                `${movement.movement_type} ${movement.quantity > 0 ? "+" : ""}${movement.quantity} for ` +
                `${movement.sku} (${movement.product_name}): ${movement.on_hand_before} -> ${movement.on_hand_after} on hand.`,
            },
          ],
          structuredContent: movement,
        };
      } catch (err) {
        if (err instanceof BusinessInputError) {
          return { isError: true, content: [{ type: "text" as const, text: err.message }] };
        }
        throw err;
      }
    },
  );
}
