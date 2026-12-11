/**
 * The widget library's props, as the browser bundle sees them.
 *
 * This mirrors src/dashboard/blocks.ts and the tool output schemas. A widget
 * may not import server code (ARCHITECTURE.md rule 8), so the shapes are
 * written twice on purpose. Keep the two sides in sync when a payload
 * changes; the server side is covered by tests.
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

/** What get_inventory_dashboard returns. */
export interface DashboardPayload {
  intent: string;
  title: string;
  blocks: Block[];
}

/** What get_stock_levels returns. */
export interface StockRow {
  product_id: number;
  sku: string;
  product_name: string;
  category: string;
  unit: string;
  reorder_point: number;
  reorder_quantity: number;
  on_hand: number;
  needs_reorder: boolean;
  cost_price: string;
  supplier_id: number | null;
  supplier_name: string | null;
}

export interface StockTablePayload {
  rows: StockRow[];
  totals: {
    products: number;
    low_stock: number;
    out_of_stock: number;
    stock_value_cost: string;
    stock_value_sale: string;
  };
  summary: string;
}

/** What get_reorder_suggestions returns. */
export interface ReorderSuggestion {
  product_id: number;
  supplier_id: number | null;
  supplier_name: string;
  sku: string;
  product_name: string;
  on_hand: number;
  reorder_point: number;
  suggested_quantity: number;
  unit_cost: string;
  line_value: string;
}

export interface ReorderPayload {
  suggestions: ReorderSuggestion[];
  suppliers: { supplier_id: number; supplier_name: string }[];
  summary: string;
}

/** What get_purchase_order returns. */
export interface PoItem {
  product_id: number;
  sku: string;
  product_name: string;
  quantity: number;
  unit_cost: string;
  line_total: string;
}

export interface PurchaseOrder {
  po_id: string;
  supplier_id: number;
  supplier_name: string;
  status: string;
  order_date: string;
  expected_date: string | null;
  notes: string;
  created_by: string;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
  line_count: number;
  total: string;
  items: PoItem[];
}

export interface PoCardPayload {
  purchaseOrder: PurchaseOrder;
}

/** What view_po_draft and add_to_po_draft return. */
export interface DraftItem {
  productId: number;
  sku: string;
  productName: string;
  quantity: number;
  unitCost?: number;
}

export interface Draft {
  supplierId?: number;
  supplierName?: string;
  expectedDate?: string;
  notes?: string;
  items: DraftItem[];
  updatedAt: number;
  submitting: boolean;
}

export interface DraftPayload {
  draft: Draft | null;
}

/** What get_import_status returns. */
export interface ImportRecord {
  import_id: string;
  kind: "price_list" | "stock_count";
  status: string;
  total_rows: number;
  done_rows: number;
  failed_rows: number;
  reason: string | null;
  finished: boolean;
  failures: { row_number: number; reason: string | null }[];
}

export interface ImportPayload {
  imports: ImportRecord[];
}
