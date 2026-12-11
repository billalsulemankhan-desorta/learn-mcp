import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DbConfig } from "../db/inventory";
import type { WriteLimitCheck } from "../durable/user-state-client";
import { IMPORT_COLUMNS, IMPORT_KINDS, MAX_IMPORT_BYTES, parseStockCsv } from "../imports/csv";
import { canImport, createImport, getImport, IMPORT_QUEUE_BATCH, listFailures, listImports, type ImportMessage } from "../imports/imports";
import { isManager, type TenantContext } from "../tenant";
import { IMPORT_STATUS_URI } from "../widgets/uris";

export interface ImportToolDeps {
  db: DbConfig;
  tenant: TenantContext;
  queue: Queue<ImportMessage>;
  checkWriteLimit: WriteLimitCheck;
}

export function registerImportTools(server: McpServer, deps: ImportToolDeps): void {
  server.registerTool(
    "import_stock_csv",
    {
      title: "Import a supplier price list or stock count from CSV",
      description:
        "Starts a background import from CSV and returns an import id immediately: the chat does not wait. " +
        "kind 'price_list' updates each product's cost from columns sku,unit_cost (manager only). " +
        "kind 'stock_count' reconciles counted stock from columns sku,counted_quantity by writing one count " +
        "movement per difference (staff may do it). Bad rows are reported per row with their reason, never lost. " +
        "Poll get_import_status with the import id.",
      inputSchema: z.object({
        kind: z.enum(IMPORT_KINDS).describe("'price_list' or 'stock_count'."),
        csv: z
          .string()
          .min(1)
          .max(MAX_IMPORT_BYTES + 1)
          .describe(
            `CSV text with the exact header for the kind (${IMPORT_KINDS.map((kind) => `${kind}: ${IMPORT_COLUMNS[kind].join(",")}`).join("; ")}). Keep it small (the text passes through the model's context).`,
          ),
      }),
      outputSchema: z.object({
        importId: z.string(),
        kind: z.enum(IMPORT_KINDS),
        totalRows: z.number(),
        batches: z.number(),
        message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ kind, csv }) => {
      if (!canImport(deps.tenant.role, kind)) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text:
                `Forbidden (403): a ${kind} import requires the manager role. ` +
                `You are "${deps.tenant.role}" in this company; staff may import a stock count.`,
            },
          ],
        };
      }

      const parsed = parseStockCsv(csv, kind);
      if (!parsed.ok) {
        return { isError: true, content: [{ type: "text" as const, text: parsed.error }] };
      }

      const limited = await deps.checkWriteLimit();
      if (limited) return limited;

      const importId = crypto.randomUUID();
      await createImport(deps.db, {
        importId,
        userId: deps.tenant.userId,
        kind,
        totalRows: parsed.rows.length,
      });

      const batches: ImportMessage[] = [];
      for (let index = 0; index < parsed.rows.length; index += IMPORT_QUEUE_BATCH) {
        batches.push({
          orgId: deps.tenant.orgId,
          userId: deps.tenant.userId,
          requestId: deps.tenant.requestId,
          importId,
          kind,
          rows: parsed.rows.slice(index, index + IMPORT_QUEUE_BATCH),
        });
      }
      await deps.queue.sendBatch(batches.map((body) => ({ body })));

      const message =
        `Import ${importId} queued: ${parsed.rows.length} row(s) in ${batches.length} batch(es) of up to ` +
        `${IMPORT_QUEUE_BATCH}. Poll get_import_status with importId "${importId}".`;
      return {
        content: [{ type: "text", text: message }],
        structuredContent: { importId, kind, totalRows: parsed.rows.length, batches: batches.length, message },
      };
    },
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Get an import's status",
      description:
        "Read-only. Reports rows done, rows failed with reasons, and whether an import is finished, for the " +
        "signed-in company's imports only. Failures are summarized (at most five per import). Omit the id to see " +
        "the latest imports. The host renders the import-status screen.",
      inputSchema: z.object({
        importId: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("An import id from import_stock_csv. Omit it to see the latest imports."),
        limit: z.number().int().min(1).max(10).optional().describe("How many recent imports to list (1-10, default 5)."),
      }),
      outputSchema: z.object({
        imports: z.array(
          z.object({
            import_id: z.string(),
            kind: z.enum(IMPORT_KINDS),
            status: z.string(),
            total_rows: z.number(),
            done_rows: z.number(),
            failed_rows: z.number(),
            reason: z.string().nullable(),
            finished: z.boolean(),
            failures: z.array(z.object({ row_number: z.number(), reason: z.string().nullable() })),
          }),
        ),
      }),
      _meta: { ui: { resourceUri: IMPORT_STATUS_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ importId, limit }) => {
      const records = importId
        ? [await getImport(deps.db, importId)].filter((record) => record !== null)
        : await listImports(deps.db, limit ?? 5);

      if (importId && records.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `No import "${importId}" in your company. Check the id from import_stock_csv.`,
            },
          ],
        };
      }

      const imports = [];
      for (const record of records) {
        const failures = await listFailures(deps.db, record.import_id, 5);
        imports.push({
          import_id: record.import_id,
          kind: record.kind,
          status: record.status,
          total_rows: record.total_rows,
          done_rows: record.done_rows,
          failed_rows: record.failed_rows,
          reason: record.reason,
          finished: record.status === "completed" || record.status === "refused",
          failures,
        });
      }

      const lines = imports.map(
        (record) =>
          `- ${record.import_id} (${record.kind}): ${record.status}${record.finished ? " (finished)" : ""}, ` +
          `${record.done_rows}/${record.total_rows} done, ${record.failed_rows} failed` +
          (record.reason ? `, reason: ${record.reason}` : "") +
          (record.failures.length
            ? `\n  failures: ${record.failures.map((failure) => `row ${failure.row_number}: ${failure.reason}`).join("; ")}`
            : ""),
      );

      return {
        content: [{ type: "text", text: lines.join("\n") || "No imports yet." }],
        structuredContent: { imports },
      };
    },
  );
}

/** Kept so the test that checks the manager-only rule has one source. */
export const PRICE_LIST_IS_MANAGER_ONLY = !canImport("member", "price_list") && isManager("admin");
