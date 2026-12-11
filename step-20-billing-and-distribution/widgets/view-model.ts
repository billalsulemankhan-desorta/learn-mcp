/**
 * The widget library's props, as the browser bundle sees them.
 *
 * This mirrors src/dashboard/blocks.ts. A widget may not import server code
 * (ARCHITECTURE.md rule 8), so the shapes are written twice on purpose. Keep
 * the two files in sync when a block changes; the server side is tested.
 */

export interface KpiBlock {
  kind: "kpi";
  title: string;
  value: string;
  detail?: string;
}

export interface TableBlock {
  kind: "table";
  title: string;
  columns: { key: string; label: string; align?: "left" | "right" }[];
  rows: Record<string, string | number>[];
  note?: string;
}

export interface ChartBlock {
  kind: "chart";
  title: string;
  series: { label: string; value: number; estimated?: boolean }[];
  valueLabel?: string;
  note?: string;
}

export interface FormBlock {
  kind: "form";
  title: string;
  submitTool: string;
  submitLabel: string;
  fields: {
    name: string;
    label: string;
    type: "text" | "email" | "date" | "number" | "select";
    required?: boolean;
    options?: string[];
    value?: string;
    placeholder?: string;
  }[];
  note?: string;
}

export interface ReportBlock {
  kind: "report";
  title: string;
  sections: { heading: string; lines: string[] }[];
}

export type Block = KpiBlock | TableBlock | ChartBlock | FormBlock | ReportBlock;

/** What get_sales_dashboard returns. */
export interface DashboardPayload {
  intent: string;
  title: string;
  blocks: Block[];
}
