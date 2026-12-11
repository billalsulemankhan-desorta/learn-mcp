import { BlockList } from "./blocks";
import { baseStyles, colors, useStructuredResult } from "./shared";
import type { Block } from "./view-model";

interface ImportRecord {
  import_id: string;
  status: string;
  total_rows: number;
  done_rows: number;
  failed_rows: number;
  reason: string | null;
  finished: boolean;
  failures: { row_number: number; reason: string | null }[];
}

interface ImportPayload {
  imports: ImportRecord[];
}

/**
 * Linked to get_import_status.
 *
 * The import itself runs in the background (the queue consumer); this widget
 * only shows its progress, composed from KPI cards, a table and a report for
 * the failed rows.
 */
export function ImportStatus() {
  const payload = useStructuredResult<ImportPayload>();
  const imports = payload?.imports ?? [];
  const running = imports.filter((record) => !record.finished).length;
  const done = imports.reduce((sum, record) => sum + record.done_rows, 0);
  const total = imports.reduce((sum, record) => sum + record.total_rows, 0);
  const failed = imports.reduce((sum, record) => sum + record.failed_rows, 0);

  const blocks: Block[] = [
    {
      kind: "kpi",
      title: "Imports shown",
      value: String(imports.length),
      detail: running > 0 ? `${running} still running` : "all finished",
    },
    { kind: "kpi", title: "Rows imported", value: `${done}/${total}`, detail: `${failed} failed` },
    {
      kind: "table",
      title: "Imports",
      columns: [
        { key: "import_id", label: "Import" },
        { key: "status", label: "Status" },
        { key: "done", label: "Done", align: "right" },
        { key: "failed", label: "Failed", align: "right" },
        { key: "reason", label: "Reason" },
      ],
      rows: imports.map((record) => ({
        import_id: record.import_id,
        status: record.status,
        done: `${record.done_rows}/${record.total_rows}`,
        failed: record.failed_rows,
        reason: record.reason ?? "-",
      })),
      note: imports.length === 0 ? "No imports yet: start one with bulk_import_orders." : undefined,
    },
  ];

  const failedRows = imports.flatMap((record) =>
    record.failures.map((failure) => ({
      import_id: record.import_id,
      row_number: failure.row_number,
      reason: failure.reason ?? "no reason recorded",
    })),
  );
  if (failedRows.length > 0) {
    blocks.push({
      kind: "report",
      title: "Failed rows",
      sections: [
        {
          heading: "What failed, and why",
          lines: failedRows.map(
            (row) => `${row.import_id} row ${row.row_number}: ${row.reason}`,
          ),
        },
        {
          heading: "What to do",
          lines: [
            "Fix the row in your CSV and import it again; successful rows are not repeated.",
            "A failed row never becomes an order, so nothing is half-written.",
          ],
        },
      ],
    });
  }

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      {payload ? (
        <BlockList blocks={blocks} />
      ) : (
        <p style={{ color: colors.muted }}>Waiting for import status…</p>
      )}
    </div>
  );
}
