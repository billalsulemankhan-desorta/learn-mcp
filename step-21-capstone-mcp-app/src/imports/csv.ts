export const IMPORT_KINDS = ["price_list", "stock_count"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** The exact header each kind accepts, in order. */
export const IMPORT_COLUMNS: Record<ImportKind, readonly string[]> = {
  price_list: ["sku", "unit_cost"],
  stock_count: ["sku", "counted_quantity"],
};

export const MAX_IMPORT_BYTES = 20_000;
export const MAX_IMPORT_ROWS = 200;
export const IMPORT_BATCH_SIZE = 50;

export interface CsvRow {
  rowNumber: number;
  values: Record<string, string>;
}

export type ParsedCsv =
  | { ok: true; rows: CsvRow[] }
  | { ok: false; error: string };

/** Splits one CSV line, honouring simple double-quoted fields. */
function splitLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current.trim());
  return fields;
}

/**
 * Validates the header and size limit for one kind. Row-level validation
 * happens later, in the consumer, so bad rows are reported instead of
 * rejecting the whole import.
 */
export function parseStockCsv(text: string, kind: ImportKind): ParsedCsv {
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: `The CSV is too large (${text.length} bytes, maximum ${MAX_IMPORT_BYTES}).` };
  }

  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length < 2) {
    return { ok: false, error: "The CSV needs a header and at least one data row." };
  }

  const header = splitLine(lines[0]);
  const expected = [...IMPORT_COLUMNS[kind]];
  if (header.length !== expected.length || header.some((column, index) => column !== expected[index])) {
    return {
      ok: false,
      error: `For a ${kind} import the header must be exactly: ${expected.join(",")} (got: ${header.join(",")}).`,
    };
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_IMPORT_ROWS) {
    return { ok: false, error: `Too many rows (${dataLines.length}, maximum ${MAX_IMPORT_ROWS}). Split the file.` };
  }

  const rows: CsvRow[] = dataLines.map((line, index) => {
    const fields = splitLine(line);
    const values: Record<string, string> = {};
    expected.forEach((column, columnIndex) => {
      values[column] = fields[columnIndex] ?? "";
    });
    return { rowNumber: index + 1, values };
  });

  return { ok: true, rows };
}

export interface ValidatedRow {
  rowNumber: number;
  sku: string;
  /** The unit cost for a price list, the counted quantity for a stock count. */
  value: number;
}

export type RowValidation = { ok: true; row: ValidatedRow } | { ok: false; reason: string };

/** Strict per-row validation, reported per row instead of failing the batch. */
export function validateRow(kind: ImportKind, row: CsvRow): RowValidation {
  const sku = (row.values.sku ?? "").trim();
  if (!sku) return { ok: false, reason: "sku is required." };

  if (kind === "price_list") {
    const raw = row.values.unit_cost ?? "";
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < 0) {
      return { ok: false, reason: "unit_cost must be a number of 0 or more." };
    }
    return { ok: true, row: { rowNumber: row.rowNumber, sku, value: Math.round(value * 100) / 100 } };
  }

  const raw = row.values.counted_quantity ?? "";
  const value = Number(raw);
  if (raw === "" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    return { ok: false, reason: "counted_quantity must be a whole number from 0 to 1000000." };
  }
  return { ok: true, row: { rowNumber: row.rowNumber, sku, value } };
}
