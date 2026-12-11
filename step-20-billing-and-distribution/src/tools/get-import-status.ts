import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DbConfig } from "../db/queries";
import { getImport, listFailures, listImports } from "../imports/imports";
import { IMPORT_STATUS_URI } from "../widgets/uris";

const input = z.object({
  importId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("An import ID from bulk_import_orders. Omit it to see the latest imports."),
  limit: z.number().int().min(1).max(10).optional().describe("How many recent imports to list (1-10, default 5)."),
});

const importSchema = z.object({
  import_id: z.string(),
  status: z.string(),
  total_rows: z.number(),
  done_rows: z.number(),
  failed_rows: z.number(),
  reason: z.string().nullable(),
  finished: z.boolean(),
  failures: z.array(z.object({ row_number: z.number(), reason: z.string().nullable() })),
});

const output = z.object({ imports: z.array(importSchema) });

export function registerGetImportStatus(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "get_import_status",
    {
      title: "Get an import's status",
      description:
        "Read-only. Reports rows done, rows failed with reasons, and whether an import is finished, for the " +
        "signed-in company's imports only. Failures are summarized (at most five per import).",
      inputSchema: input,
      outputSchema: output,
      // The host renders the import-status widget with the tool result.
      _meta: { ui: { resourceUri: IMPORT_STATUS_URI } },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ importId, limit }) => {
      const records = importId
        ? [await getImport(db, importId)].filter((record) => record !== null)
        : await listImports(db, limit ?? 5);

      if (importId && records.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `No import "${importId}" in your company. Check the id from bulk_import_orders.`,
            },
          ],
        };
      }

      const imports = [];
      for (const record of records) {
        const failures = await listFailures(db, record.import_id, 5);
        imports.push({
          import_id: record.import_id,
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
          `- ${record.import_id}: ${record.status}${record.finished ? " (finished)" : ""}, ` +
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
