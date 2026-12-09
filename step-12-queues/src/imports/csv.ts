export const IMPORT_COLUMNS = [
  "order_date",
  "customer_email",
  "payment_method",
  "sales_rep",
  "product_name",
  "quantity",
] as const;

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
 * Validates the header and size limit. Row-level validation happens later,
 * in the consumer, so bad rows are reported instead of rejecting the import.
 */
export function parseOrdersCsv(text: string): ParsedCsv {
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: `The CSV is too large (${text.length} bytes, maximum ${MAX_IMPORT_BYTES}).` };
  }

  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length < 2) {
    return { ok: false, error: "The CSV needs a header and at least one data row." };
  }

  const header = splitLine(lines[0]);
  const expected = [...IMPORT_COLUMNS];
  if (header.length !== expected.length || header.some((column, index) => column !== expected[index])) {
    return {
      ok: false,
      error: `The header must be exactly: ${expected.join(",")} (got: ${header.join(",")}).`,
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
  orderDate: string;
  customerEmail: string;
  paymentMethod: "Cash" | "Bank Transfer";
  salesRep: string;
  productName: string;
  quantity: number;
}

export type RowValidation = { ok: true; row: ValidatedRow } | { ok: false; reason: string };

/** Strict per-row validation, reported per row instead of failing the batch. */
export function validateRow(row: CsvRow): RowValidation {
  const { order_date, customer_email, payment_method, sales_rep, product_name, quantity } = row.values;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(order_date ?? "")) return { ok: false, reason: "order_date must be YYYY-MM-DD." };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer_email ?? "")) return { ok: false, reason: "customer_email is not an email." };
  if (payment_method !== "Cash" && payment_method !== "Bank Transfer") {
    return { ok: false, reason: "payment_method must be 'Cash' or 'Bank Transfer'." };
  }
  if (!sales_rep) return { ok: false, reason: "sales_rep is required." };
  if (!product_name) return { ok: false, reason: "product_name is required." };
  const parsedQuantity = Number(quantity);
  if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1 || parsedQuantity > 10_000) {
    return { ok: false, reason: "quantity must be a whole number from 1 to 10000." };
  }
  return {
    ok: true,
    row: {
      rowNumber: row.rowNumber,
      orderDate: order_date,
      customerEmail: customer_email,
      paymentMethod: payment_method,
      salesRep: sales_rep,
      productName: product_name,
      quantity: parsedQuantity,
    },
  };
}
