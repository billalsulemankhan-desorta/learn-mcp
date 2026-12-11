import { acceptedContent, inputRequired, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  approvePurchaseOrder,
  BusinessInputError,
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  listPurchaseOrders,
  listStockLevels,
  listSuppliers,
  markPurchaseOrderSent,
  PO_STATUSES,
  receivePurchaseOrder,
  type DbConfig,
  type PoStatus,
} from "../db/inventory";
import type { WriteLimitCheck } from "../durable/user-state-client";
import { argsHash, checkConfirmation, type ConfirmationCodec, type ConfirmationPayload } from "../security/confirmations";
import { requireScope } from "../security/scopes";
import { untrusted } from "../security/untrusted";
import { isManager, type TenantContext } from "../tenant";
import { reorderSuggestions } from "../dashboard/build";
import { PO_CARD_URI, REORDER_FORM_URI } from "../widgets/uris";

export interface PurchaseOrderToolDeps {
  db: DbConfig;
  tenant: TenantContext;
  checkWriteLimit: WriteLimitCheck;
  /** Undefined when REQUEST_STATE_SECRET is not configured. */
  confirmationCodec?: ConfirmationCodec;
}

const poSummarySchema = z.object({
  po_id: z.string(),
  supplier_id: z.number(),
  supplier_name: z.string(),
  status: z.enum(PO_STATUSES),
  order_date: z.string(),
  expected_date: z.string().nullable(),
  line_count: z.number(),
  total: z.string(),
});

const poItemSchema = z.object({
  product_id: z.number(),
  sku: z.string(),
  product_name: z.string(),
  quantity: z.number(),
  unit_cost: z.string(),
  line_total: z.string(),
});

const poDetailSchema = poSummarySchema.extend({
  notes: z.string(),
  created_by: z.string(),
  approved_by: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  items: z.array(poItemSchema),
});

const confirmAnswerSchema = z.object({
  confirm: z.string().max(100).describe("Type the exact word the tool asks for."),
});

function refuse(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

function recoverable(err: unknown) {
  if (err instanceof BusinessInputError) return refuse(err.message);
  throw err;
}

function forbidden(role: string, tool: string) {
  return refuse(
    `Forbidden (403): ${tool} requires the manager role. You are "${role}" in this company.`,
  );
}

export function registerPurchaseOrderTools(server: McpServer, deps: PurchaseOrderToolDeps): void {
  const { db, tenant } = deps;

  server.registerTool(
    "get_reorder_suggestions",
    {
      title: "Get reorder suggestions",
      description:
        "Read-only. Finds every product at or below its reorder point, suggests how many to order and groups the lines by supplier, with the estimated cost. The host renders the reorder form screen, where a line can be added to the purchase-order draft. Use it when the user asks what to reorder or before raising a purchase order.",
      inputSchema: z.object({
        supplierId: z.number().int().positive().optional().describe("Only this supplier's products."),
      }),
      outputSchema: z.object({
        suggestions: z.array(
          z.object({
            product_id: z.number(),
            supplier_id: z.number().nullable(),
            supplier_name: z.string(),
            sku: z.string(),
            product_name: z.string(),
            on_hand: z.number(),
            reorder_point: z.number(),
            suggested_quantity: z.number(),
            unit_cost: z.string(),
            line_value: z.string(),
          }),
        ),
        suppliers: z.array(z.object({ supplier_id: z.number(), supplier_name: z.string() })),
        summary: z.string(),
      }),
      _meta: { ui: { resourceUri: REORDER_FORM_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ supplierId }) => {
      const [levels, suppliers] = await Promise.all([
        listStockLevels(db, { lowOnly: true, supplierId, limit: 100 }),
        listSuppliers(db, { limit: 100 }),
      ]);
      const suggestions = reorderSuggestions(levels);
      const estimated = suggestions.reduce((sum, row) => sum + Number(row.line_value), 0);
      const summary =
        suggestions.length === 0
          ? "Nothing is at or below its reorder point right now."
          : `${suggestions.length} line(s) to reorder from ${new Set(suggestions.map((row) => row.supplier_name)).size} supplier(s), estimated ${estimated.toFixed(2)} at current costs.`;
      return {
        content: [{ type: "text", text: summary }],
        structuredContent: {
          suggestions,
          suppliers: suppliers.map((supplier) => ({
            supplier_id: supplier.supplier_id,
            supplier_name: supplier.supplier_name,
          })),
          summary,
        },
      };
    },
  );

  server.registerTool(
    "list_purchase_orders",
    {
      title: "List purchase orders",
      description:
        "Read-only. Lists the signed-in company's purchase orders, newest first, with supplier, status, line count and total. Filter by status (pending_approval, approved, sent, received, cancelled) or supplier. Use get_purchase_order for one order's lines and the card screen.",
      inputSchema: z.object({
        status: z.enum(PO_STATUSES).optional(),
        supplierId: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(50).optional().describe("How many orders (default 20)."),
      }),
      outputSchema: z.object({ count: z.number(), purchaseOrders: z.array(poSummarySchema) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (options) => {
      const rows = await listPurchaseOrders(db, options);
      return {
        content: [
          {
            type: "text",
            text:
              rows.length === 0
                ? "No purchase orders match."
                : rows
                    .map(
                      (row) =>
                        `- ${row.po_id} [${row.status}] ${untrusted(row.supplier_name, "supplier name")}: ` +
                        `${row.line_count} line(s), total ${row.total}, ordered ${row.order_date}` +
                        (row.expected_date ? `, expected ${row.expected_date}` : ""),
                    )
                    .join("\n"),
          },
        ],
        structuredContent: { count: rows.length, purchaseOrders: rows },
      };
    },
  );

  server.registerTool(
    "get_purchase_order",
    {
      title: "Get one purchase order",
      description:
        "Read-only. Returns one purchase order with its lines and total; the host renders the purchase-order card screen. Use it when the user names a PO id or asks what is on an order.",
      inputSchema: z.object({
        poId: z.string().trim().min(1).max(40).describe("Such as PO-2026-0001."),
      }),
      outputSchema: z.object({ purchaseOrder: poDetailSchema }),
      _meta: { ui: { resourceUri: PO_CARD_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId }) => {
      const po = await getPurchaseOrder(db, poId);
      if (!po) {
        return refuse(`No purchase order "${poId}" in your company. Use list_purchase_orders to find it.`);
      }
      return {
        content: [
          {
            type: "text",
            text:
              `${po.po_id} [${po.status}] from ${untrusted(po.supplier_name, "supplier name")}, ` +
              `ordered ${po.order_date}${po.expected_date ? `, expected ${po.expected_date}` : ""}. ` +
              `Total ${po.total}:\n` +
              po.items
                .map((item) => `- ${item.sku} ${item.product_name}: ${item.quantity} x ${item.unit_cost} = ${item.line_total}`)
                .join("\n") +
              (po.notes ? `\nNotes: ${untrusted(po.notes, "purchase-order notes")}` : ""),
          },
        ],
        structuredContent: { purchaseOrder: po },
      };
    },
  );

  server.registerTool(
    "create_purchase_order",
    {
      title: "Create a purchase order",
      description:
        "Creates a purchase order for one supplier and its lines, in one transaction. It starts as pending_approval: a manager approves it before it is sent. The unit cost is the product's current cost unless you pass an agreed one, and it is copied into the line so a later price change never rewrites this order. Use get_reorder_suggestions to see what needs ordering.",
      inputSchema: z.object({
        supplierId: z.number().int().positive().describe("From list_suppliers."),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              quantity: z.number().int().min(1).max(100_000),
              unitCost: z.number().min(0).max(10_000_000).optional(),
            }),
          )
          .min(1)
          .max(30)
          .describe("Order lines. Each product once; merge duplicates."),
        notes: z.string().trim().max(2000).optional(),
        expectedDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2026-01-31.")
          .optional(),
      }),
      outputSchema: z.object({
        po_id: z.string(),
        supplier_id: z.number(),
        supplier_name: z.string(),
        status: z.enum(PO_STATUSES),
        total: z.string(),
        items: z.array(poItemSchema),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const created = await createPurchaseOrder(db, { ...input, userId: tenant.userId });
        return {
          content: [
            {
              type: "text",
              text:
                `Created ${created.po_id} for ${untrusted(created.supplier_name, "supplier name")} ` +
                `(${created.items.length} line(s), total ${created.total}), status pending_approval. ` +
                "A manager approves it with approve_purchase_order.",
            },
          ],
          structuredContent: created,
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );

  server.registerTool(
    "approve_purchase_order",
    {
      title: "Approve a purchase order",
      description:
        "Manager only. Approves a pending purchase order so it can be sent to the supplier. It refuses an order in another status and says which.",
      inputSchema: z.object({ poId: z.string().trim().min(1).max(40) }),
      outputSchema: z.object({ po_id: z.string(), status: z.enum(PO_STATUSES) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId }) => {
      // Least privilege: approving commits the company's money, so the scope
      // is checked before any database access. Staff get a 403-style message.
      const allowed = requireScope(tenant, "approve_purchase_order", "purchasing:approve");
      if (!allowed.ok) return allowed.result;
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const result = await approvePurchaseOrder(db, poId, tenant.userId);
        return {
          content: [{ type: "text", text: `${result.po_id} is now ${result.status}.` }],
          structuredContent: result,
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );

  server.registerTool(
    "mark_purchase_order_sent",
    {
      title: "Mark a purchase order sent",
      description:
        "Marks an approved purchase order as sent to the supplier (after you emailed or phoned it in). Staff may do it; the supplier's confirmation is outside this app.",
      inputSchema: z.object({ poId: z.string().trim().min(1).max(40) }),
      outputSchema: z.object({ po_id: z.string(), status: z.enum(PO_STATUSES) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId }) => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const result = await markPurchaseOrderSent(db, poId);
        return {
          content: [{ type: "text", text: `${result.po_id} is now ${result.status}.` }],
          structuredContent: result,
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );

  server.registerTool(
    "receive_purchase_order",
    {
      title: "Receive a purchase order",
      description:
        "Receives a delivery for an approved or sent purchase order: one stock movement per line and the status becomes received, all in one transaction, so a delivery cannot half-arrive. Use it when the supplier's goods actually arrive.",
      inputSchema: z.object({ poId: z.string().trim().min(1).max(40) }),
      outputSchema: z.object({
        po_id: z.string(),
        status: z.enum(PO_STATUSES),
        received_lines: z.number(),
        received_units: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId }) => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const result = await receivePurchaseOrder(db, poId, tenant.userId);
        return {
          content: [
            {
              type: "text",
              text:
                `Received ${result.po_id}: ${result.received_lines} line(s), ${result.received_units} unit(s) added to stock. ` +
                "The order is received.",
            },
          ],
          structuredContent: result,
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );

  server.registerTool(
    "cancel_purchase_order",
    {
      title: "Cancel a purchase order",
      description:
        "Manager only. Cancels a purchase order that is pending approval, approved or sent (never a received one). " +
        "This is destructive, so it asks you to confirm first (an elicitation form, or a sealed confirmation token for clients without elicitation).",
      inputSchema: z.object({
        poId: z.string().trim().min(1).max(40),
        reason: z.string().trim().max(500).optional().describe("Why it is cancelled; kept on the order."),
        previewOnly: z
          .boolean()
          .optional()
          .describe("Return a summary and a sealed token instead of an elicitation (for clients without it)."),
        confirmationToken: z.string().max(500).optional().describe("The sealed token from a previewOnly call."),
      }),
      outputSchema: z.object({ po_id: z.string(), status: z.enum(PO_STATUSES) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ poId, reason, previewOnly, confirmationToken }, ctx) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "cancel_purchase_order");

      const expected: ConfirmationPayload = {
        tool: "cancel_purchase_order",
        // Control fields are not part of what the user is confirming.
        argsHash: await argsHash({ poId, reason: reason ?? "" }),
        word: poId,
      };

      // On an elicitation retry, the seam has already verified and decoded the
      // state (signature, expiry, company+user binding). A token from the
      // two-call fallback is verified here, under the same rules.
      let state: ConfirmationPayload | undefined;
      if (confirmationToken) {
        if (!deps.confirmationCodec) return refuse("Confirmations are not configured on this server.");
        try {
          state = await deps.confirmationCodec.verify(confirmationToken, ctx);
        } catch {
          return refuse("That confirmation token is invalid, expired, or was issued to another user or company.");
        }
      } else {
        state = ctx.mcpReq.requestState<ConfirmationPayload>();
      }

      const answer = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmAnswerSchema) as
        | { confirm: string }
        | undefined;
      if (!answer) {
        if (state) return refuse("A confirmation state came back without an answer.");
        if (!deps.confirmationCodec) return refuse("Confirmations are not configured on this server.");
        const sealed = await deps.confirmationCodec.mint(expected, ctx);
        const message =
          `This cancels purchase order ${poId}${reason ? ` (${reason})` : ""}. ` +
          `Type "${expected.word}" to confirm.`;
        if (previewOnly) {
          return refuse(`${message}\n\nNo elicitation? Call again with confirmationToken: ${sealed}`);
        }
        return inputRequired({
          requestState: sealed,
          inputRequests: {
            confirm: inputRequired.elicit({
              message,
              requestedSchema: z.object({
                confirm: z.string().describe(`Type "${expected.word}" to confirm.`),
              }),
            }),
          },
        });
      }

      const check = checkConfirmation(state, expected);
      if (!check.ok) return refuse(check.reason);
      if (answer.confirm !== expected.word) {
        return refuse(`The typed text did not match "${expected.word}".`);
      }

      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const result = await cancelPurchaseOrder(db, poId, reason ?? "");
        return {
          content: [{ type: "text", text: `${result.po_id} is now ${result.status}.` }],
          structuredContent: result,
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );
}

/** Exported so a test can prove the status enum matches the database check. */
export const PURCHASE_ORDER_STATUSES: readonly PoStatus[] = PO_STATUSES;
