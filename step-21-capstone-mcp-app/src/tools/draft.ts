import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BusinessInputError,
  createPurchaseOrder,
  getProduct,
  getSupplier,
  type DbConfig,
} from "../db/inventory";
import { draftProblems, type Draft } from "../durable/draft";
import type { UserStateStub, WriteLimitCheck } from "../durable/user-state-client";
import type { TenantContext } from "../tenant";
import { PO_DRAFT_URI } from "../widgets/uris";

export interface DraftToolDeps {
  db: DbConfig;
  tenant: TenantContext;
  userState: UserStateStub;
  checkWriteLimit: WriteLimitCheck;
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2026-01-31.")
  .describe("A date in YYYY-MM-DD form.");

const draftSchema = z.object({
  supplierId: z.number().optional(),
  supplierName: z.string().optional(),
  expectedDate: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(
    z.object({
      productId: z.number(),
      sku: z.string(),
      productName: z.string(),
      quantity: z.number(),
      unitCost: z.number().optional(),
    }),
  ),
  updatedAt: z.number(),
  submitting: z.boolean(),
});

function draftText(draft: Draft | null): string {
  if (!draft) return "The draft is empty. Use add_to_po_draft to start one.";
  const header = [
    draft.supplierName ? `supplier ${draft.supplierName}` : "no supplier yet",
    draft.expectedDate ? `expected ${draft.expectedDate}` : "no expected date",
    draft.notes ? `notes: ${draft.notes}` : "no notes",
  ].join(", ");
  const lines = draft.items.map(
    (item) =>
      `- ${item.sku} ${item.productName} x ${item.quantity}` +
      (item.unitCost !== undefined ? ` at ${item.unitCost}` : " at the current cost"),
  );
  return `Draft (${header}):\n${lines.join("\n") || "- (no products)"}`;
}

export function registerDraftTools(server: McpServer, deps: DraftToolDeps): void {
  server.registerTool(
    "add_to_po_draft",
    {
      title: "Add to the purchase-order draft",
      description:
        "Adds a product (or updates the header: supplier, expected date, notes) to your purchase-order draft. " +
        "The draft is per user and survives between messages. Call view_po_draft to review it, then submit_po_draft to raise the real order.",
      inputSchema: z.object({
        productId: z.number().int().positive().describe("From list_products or get_reorder_suggestions."),
        quantity: z.number().int().min(1).max(100_000),
        unitCost: z.number().min(0).max(10_000_000).optional().describe("An agreed cost; omit for the current one."),
        supplierId: z.number().int().positive().optional().describe("From list_suppliers."),
        expectedDate: isoDate.optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
      outputSchema: z.object({ draft: draftSchema }),
      // The host renders the draft widget with the tool result.
      _meta: { ui: { resourceUri: PO_DRAFT_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ productId, quantity, unitCost, supplierId, expectedDate, notes }) => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        // Resolve everything the draft stores from the database, never from a
        // name the model typed: a product id is checked, the SKU is read back.
        const found = await getProduct(deps.db, productId, 1);
        if (!found) {
          return {
            isError: true,
            content: [
              { type: "text" as const, text: `No product with id ${productId} in your company. Use list_products.` },
            ],
          };
        }
        const product = found.product;

        let supplierName: string | undefined;
        if (supplierId !== undefined) {
          const supplier = await getSupplier(deps.db, supplierId);
          if (!supplier) {
            return {
              isError: true,
              content: [
                { type: "text" as const, text: `No supplier with id ${supplierId} in your company. Use list_suppliers.` },
              ],
            };
          }
          supplierName = supplier.supplier_name;
        }

        const draft = await deps.userState.addItem(
          { productId, sku: product.sku, productName: product.product_name, quantity, unitCost },
          { supplierId, supplierName, expectedDate, notes },
        );
        return {
          content: [{ type: "text", text: draftText(draft) }],
          structuredContent: { draft },
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: err instanceof Error ? err.message : "Could not update the draft." },
          ],
        };
      }
    },
  );

  server.registerTool(
    "view_po_draft",
    {
      title: "View the purchase-order draft",
      description:
        "Read-only. Shows your current purchase-order draft: supplier, expected date, notes and lines.",
      inputSchema: z.object({}),
      outputSchema: z.object({ draft: draftSchema.nullable() }),
      _meta: { ui: { resourceUri: PO_DRAFT_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const draft = await deps.userState.view();
      return {
        content: [{ type: "text", text: draftText(draft) }],
        structuredContent: { draft },
      };
    },
  );

  server.registerTool(
    "remove_from_po_draft",
    {
      title: "Remove a line from the purchase-order draft",
      description: "Removes one product from your draft. Always allowed, even when the write rate limit is reached.",
      inputSchema: z.object({ productId: z.number().int().positive() }),
      outputSchema: z.object({ draft: draftSchema.nullable() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ productId }) => {
      const draft = await deps.userState.removeItem(productId);
      return {
        content: [{ type: "text", text: draftText(draft) }],
        structuredContent: { draft },
      };
    },
  );

  server.registerTool(
    "clear_po_draft",
    {
      title: "Clear the purchase-order draft",
      description: "Deletes your current draft. Always allowed, even when the write rate limit is reached.",
      inputSchema: z.object({}),
      outputSchema: z.object({ cleared: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      await deps.userState.clear();
      return {
        content: [{ type: "text", text: "Draft cleared." }],
        structuredContent: { cleared: true },
      };
    },
  );

  server.registerTool(
    "submit_po_draft",
    {
      title: "Submit the purchase-order draft",
      description:
        "Validates the draft and saves it as a real purchase order (status pending_approval) in one transaction, then clears the draft. " +
        "If validation or the database refuses it, the draft is kept so you can fix it and try again.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        submitted: z.boolean(),
        po_id: z.string().optional(),
        total: z.string().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async () => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;

      const draft = await deps.userState.beginSubmit();
      if (!draft) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Nothing to submit: the draft is empty or a submit is already running. Use view_po_draft to check it.",
            },
          ],
        };
      }

      const problems = draftProblems(draft);
      if (problems.length > 0) {
        await deps.userState.endSubmit(false);
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `The draft is not ready: ${problems.join(" ")} Fix it with add_to_po_draft, then submit again.`,
            },
          ],
        };
      }

      try {
        const created = await createPurchaseOrder(deps.db, {
          supplierId: draft.supplierId as number,
          expectedDate: draft.expectedDate,
          notes: draft.notes,
          userId: deps.tenant.userId,
          items: draft.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            unitCost: item.unitCost,
          })),
        });
        await deps.userState.endSubmit(true);
        return {
          content: [
            {
              type: "text",
              text:
                `Submitted purchase order ${created.po_id} for ${created.supplier_name}, total ${created.total}. ` +
                "It is pending approval. The draft is cleared.",
            },
          ],
          structuredContent: { submitted: true, po_id: created.po_id, total: created.total },
        };
      } catch (err) {
        await deps.userState.endSubmit(false);
        if (err instanceof BusinessInputError) {
          return {
            isError: true,
            content: [
              { type: "text" as const, text: `${err.message} The draft is kept: fix it and submit again.` },
            ],
          };
        }
        throw err;
      }
    },
  );
}
