import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { BusinessInputError, createOrder, PAYMENT_METHODS, type DbConfig } from "../db/queries";
import { draftProblems, type Draft } from "../durable/draft";
import type { UserStateStub, WriteLimitCheck } from "../durable/user-state-client";
import { DRAFT_ORDER_URI } from "../widgets/uris";

export interface DraftToolDeps {
  db: DbConfig;
  userState: UserStateStub;
  checkWriteLimit: WriteLimitCheck;
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date like 2025-01-31.")
  .describe("A date in YYYY-MM-DD form.");

const draftSchema = z.object({
  items: z.array(z.object({ productName: z.string(), quantity: z.number() })),
  customerEmail: z.string().optional(),
  orderDate: z.string().optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  salesRep: z.string().optional(),
  updatedAt: z.number(),
  submitting: z.boolean(),
});

function draftText(draft: Draft | null): string {
  if (!draft) return "The draft is empty. Use add_to_draft to start one.";
  const header = [
    draft.customerEmail ? `customer ${draft.customerEmail}` : "no customer yet",
    draft.orderDate ? `date ${draft.orderDate}` : "no date yet",
    draft.paymentMethod ? `payment ${draft.paymentMethod}` : "no payment method yet",
    draft.salesRep ? `rep ${draft.salesRep}` : "no sales rep yet",
  ].join(", ");
  const lines = draft.items.map((item) => `- ${item.productName} x ${item.quantity}`);
  return `Draft (${header}):\n${lines.join("\n") || "- (no products)"}`;
}

export function registerDraftTools(server: McpServer, deps: DraftToolDeps): void {
  server.registerTool(
    "add_to_draft",
    {
      title: "Add to the draft order",
      description:
        "Adds a product (or updates the header: customer email, order date, payment method, sales rep) to your draft order. " +
        "The draft is per user and survives between messages. Call view_draft to review it, then submit_draft to save it.",
      inputSchema: z.object({
        productName: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(10_000),
        customerEmail: z.email().optional(),
        orderDate: isoDate.optional(),
        paymentMethod: z.enum(PAYMENT_METHODS).optional(),
        salesRep: z.string().trim().min(1).max(80).optional(),
      }),
      outputSchema: z.object({ draft: draftSchema }),
      // The host renders the draft widget with the tool result.
      _meta: { ui: { resourceUri: DRAFT_ORDER_URI } },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ productName, quantity, ...header }) => {
      const limited = await deps.checkWriteLimit();
      if (limited) return limited;
      try {
        const draft = await deps.userState.addItem({ productName, quantity }, header);
        return {
          content: [{ type: "text", text: draftText(draft) }],
          structuredContent: { draft },
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: err instanceof Error ? err.message : "Could not update the draft." }],
        };
      }
    },
  );

  server.registerTool(
    "view_draft",
    {
      title: "View the draft order",
      description: "Read-only. Shows your current draft order (items, customer, date, payment method, rep).",
      inputSchema: z.object({}),
      outputSchema: z.object({ draft: draftSchema.nullable() }),
      _meta: { ui: { resourceUri: DRAFT_ORDER_URI } },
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
    "clear_draft",
    {
      title: "Clear the draft order",
      description: "Deletes your current draft order. This is always allowed, even when the write rate limit is reached.",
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
    "submit_draft",
    {
      title: "Submit the draft order",
      description:
        "Validates the draft and saves it as a real order in the company's database in one transaction, then clears the draft. " +
        "If validation or the database refuses it, the draft is kept so you can fix it and try again.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        submitted: z.boolean(),
        order_id: z.string().optional(),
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
              text: "Nothing to submit: the draft is empty or a submit is already running. Use view_draft to check it.",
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
              text: `The draft is not ready: ${problems.join(" ")} Fix it with add_to_draft, then submit again.`,
            },
          ],
        };
      }

      try {
        const created = await createOrder(deps.db, {
          orderDate: draft.orderDate as string,
          customerEmail: draft.customerEmail as string,
          paymentMethod: draft.paymentMethod as "Cash" | "Bank Transfer",
          salesRep: draft.salesRep as string,
          items: draft.items,
        });
        await deps.userState.endSubmit(true);
        return {
          content: [
            {
              type: "text",
              text: `Submitted order ${created.order_id} for ${created.customer_name}, total ${created.total}. The draft is cleared.`,
            },
          ],
          structuredContent: { submitted: true, order_id: created.order_id, total: created.total },
        };
      } catch (err) {
        await deps.userState.endSubmit(false);
        if (err instanceof BusinessInputError) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: `${err.message} The draft is kept: fix it and submit again.`,
              },
            ],
          };
        }
        throw err;
      }
    },
  );
}
