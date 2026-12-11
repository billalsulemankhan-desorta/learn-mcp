import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DbConfig } from "../db/queries";
import type { TenantContext } from "../tenant";
import {
  IMPORT_BATCH_SIZE,
  MAX_IMPORT_BYTES,
  parseOrdersCsv,
} from "../imports/csv";
import { createImport, IMPORT_QUEUE_BATCH, type ImportMessage } from "../imports/imports";

const input = z.object({
  csv: z
    .string()
    .min(1)
    .max(MAX_IMPORT_BYTES + 1)
    .describe(
      "CSV text. Header exactly: order_date,customer_email,payment_method,sales_rep,product_name,quantity. " +
        "One order line per row. Keep it small (the text passes through the model's context).",
    ),
});

const output = z.object({
  importId: z.string(),
  totalRows: z.number(),
  batches: z.number(),
  message: z.string(),
});

export interface BulkImportDeps {
  db: DbConfig;
  tenant: TenantContext;
  queue: Queue<ImportMessage>;
}

export function registerBulkImportOrders(server: McpServer, deps: BulkImportDeps): void {
  server.registerTool(
    "bulk_import_orders",
    {
      title: "Bulk import orders from CSV",
      description:
        "Starts a background import of order lines from CSV. Validates the header and size, records the import, " +
        "splits it into batches and queues them, then returns an import ID immediately: the chat does not wait. " +
        "Poll get_import_status with the import ID. Bad rows are reported per row, not lost.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ csv }) => {
      const parsed = parseOrdersCsv(csv);
      if (!parsed.ok) {
        return { isError: true, content: [{ type: "text" as const, text: parsed.error }] };
      }

      const importId = crypto.randomUUID();
      await createImport(deps.db, {
        importId,
        userId: deps.tenant.userId,
        totalRows: parsed.rows.length,
      });

      const batches: ImportMessage[] = [];
      for (let index = 0; index < parsed.rows.length; index += IMPORT_QUEUE_BATCH) {
        batches.push({
          orgId: deps.tenant.orgId,
          userId: deps.tenant.userId,
          requestId: deps.tenant.requestId,
          importId,
          rows: parsed.rows.slice(index, index + IMPORT_QUEUE_BATCH),
        });
      }
      await deps.queue.sendBatch(batches.map((body) => ({ body })));

      const message =
        `Import ${importId} queued: ${parsed.rows.length} row(s) in ${batches.length} batch(es) of up to ` +
        `${IMPORT_QUEUE_BATCH}. Poll get_import_status with importId "${importId}".`;
      return {
        content: [{ type: "text", text: message }],
        structuredContent: {
          importId,
          totalRows: parsed.rows.length,
          batches: batches.length,
          message,
        },
      };
    },
  );
}

// Kept visible so the batch size in the tool text and the consumer stay one value.
export const IMPORT_BATCH_SIZE_IN_USE = IMPORT_BATCH_SIZE;
