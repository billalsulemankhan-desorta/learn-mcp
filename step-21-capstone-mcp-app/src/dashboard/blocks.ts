import { z } from "zod";

/**
 * The widget library's view model.
 *
 * A tool returns these blocks as structuredContent and the widget bundle
 * renders each one with the matching component (KPI card, table, chart, form,
 * report). Keeping every block a small plain object is what makes the library
 * composable: one widget can render any combination, and the payload stays
 * small enough for the model's context.
 *
 * widgets/view-model.ts repeats these shapes for the browser bundle. A widget
 * may not import server code (ARCHITECTURE.md rule 8), so the two files are
 * kept in sync by review, and the server side is covered by tests.
 */

export const BLOCK_KINDS = ["kpi", "table", "chart", "form", "report"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

const align = z.enum(["left", "right"]);

export const kpiBlockSchema = z.object({
  kind: z.literal("kpi"),
  title: z.string().describe("What the number is, such as 'Total revenue'."),
  value: z.string().describe("The number itself, already formatted."),
  detail: z.string().optional().describe("One short line of context."),
});

export const tableBlockSchema = z.object({
  kind: z.literal("table"),
  title: z.string(),
  columns: z.array(
    z.object({
      key: z.string().describe("The row field to show in this column."),
      label: z.string(),
      align: align.optional(),
    }),
  ),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
  note: z.string().optional(),
});

export const chartBlockSchema = z.object({
  kind: z.literal("chart"),
  title: z.string(),
  series: z.array(
    z.object({
      label: z.string(),
      value: z.number(),
      estimated: z.boolean().optional().describe("True for a projected value, drawn differently."),
    }),
  ),
  valueLabel: z.string().optional().describe("What the bar values mean, such as 'Revenue'."),
  note: z.string().optional(),
});

export const formBlockSchema = z.object({
  kind: z.literal("form"),
  title: z.string(),
  submitTool: z.string().describe("The tool the form calls with the field values."),
  submitLabel: z.string(),
  fields: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      type: z.enum(["text", "email", "date", "number", "select"]),
      required: z.boolean().optional(),
      options: z.array(z.string()).optional(),
      value: z.string().optional(),
      placeholder: z.string().optional(),
    }),
  ),
  note: z.string().optional(),
});

export const reportBlockSchema = z.object({
  kind: z.literal("report"),
  title: z.string(),
  sections: z.array(
    z.object({
      heading: z.string(),
      lines: z.array(z.string()),
    }),
  ),
});

export const blockSchema = z.discriminatedUnion("kind", [
  kpiBlockSchema,
  tableBlockSchema,
  chartBlockSchema,
  formBlockSchema,
  reportBlockSchema,
]);

export type DashboardBlock = z.infer<typeof blockSchema>;
export type KpiBlock = z.infer<typeof kpiBlockSchema>;
export type TableBlock = z.infer<typeof tableBlockSchema>;
export type ChartBlock = z.infer<typeof chartBlockSchema>;
export type FormBlock = z.infer<typeof formBlockSchema>;
export type ReportBlock = z.infer<typeof reportBlockSchema>;

// --- builders: keep every tool's payload in the same shapes ---

export function kpi(title: string, value: string, detail?: string): KpiBlock {
  return { kind: "kpi", title, value, detail };
}

export function table(
  title: string,
  columns: TableBlock["columns"],
  rows: TableBlock["rows"],
  note?: string,
): TableBlock {
  return { kind: "table", title, columns, rows, note };
}

export function chart(
  title: string,
  series: ChartBlock["series"],
  options: { valueLabel?: string; note?: string } = {},
): ChartBlock {
  return { kind: "chart", title, series, ...options };
}

export function form(block: Omit<FormBlock, "kind">): FormBlock {
  return { kind: "form", ...block };
}

export function report(title: string, sections: ReportBlock["sections"]): ReportBlock {
  return { kind: "report", title, sections };
}

// --- small, pure helpers the intent builders share ---

/** A money-ish value from Postgres (numeric arrives as a string) as text. */
export function amount(value: unknown): string {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number.toFixed(2) : String(value ?? "");
}

/** A table cell: JSON-safe, with a dash for null and a word for booleans. */
export function cell(value: unknown): string | number {
  if (typeof value === "string" || typeof value === "number") return value;
  if (value === null || value === undefined) return "-";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return JSON.stringify(value);
}

/** Rows -> chart series, skipping non-numeric values. */
export function seriesFrom(
  rows: readonly object[],
  labelKey: string,
  valueKey: string,
): ChartBlock["series"] {
  return rows
    .map((row) => {
      const record = row as Record<string, unknown>;
      return { label: String(record[labelKey] ?? "-"), value: Number(record[valueKey] ?? 0) };
    })
    .filter((point) => Number.isFinite(point.value));
}
