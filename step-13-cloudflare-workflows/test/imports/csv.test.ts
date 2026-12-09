import { describe, expect, it } from "vitest";
import {
  IMPORT_COLUMNS,
  MAX_IMPORT_BYTES,
  parseOrdersCsv,
  validateRow,
} from "../../src/imports/csv";

const header = IMPORT_COLUMNS.join(",");

describe("order CSV", () => {
  it("accepts the exact header and quotes fields", () => {
    const parsed = parseOrdersCsv(
      `${header}\n2025-06-01,buyer@example.com,Cash,Ayesha,"Basmati Rice 5kg",2`,
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].values.product_name).toBe("Basmati Rice 5kg");
      expect(parsed.rows[0].rowNumber).toBe(1);
    }
  });

  it("rejects a wrong header, an empty file and an oversized file", () => {
    expect(parseOrdersCsv("date,email\n2025-06-01,a@b.com")).toMatchObject({ ok: false });
    expect(parseOrdersCsv(header)).toMatchObject({ ok: false });
    expect(parseOrdersCsv(`x`.repeat(MAX_IMPORT_BYTES + 1))).toMatchObject({ ok: false });
  });

  it("validates each row strictly, with a reason", () => {
    const row = (values: Record<string, string>) => ({
      rowNumber: 1,
      values: {
        order_date: "2025-06-01",
        customer_email: "buyer@example.com",
        payment_method: "Cash",
        sales_rep: "Ayesha",
        product_name: "Rice",
        quantity: "2",
        ...values,
      },
    });

    expect(validateRow(row({})).ok).toBe(true);
    for (const bad of [
      { order_date: "01-06-2025" },
      { customer_email: "nope" },
      { payment_method: "Card" },
      { sales_rep: "" },
      { product_name: "" },
      { quantity: "0" },
      { quantity: "1.5" },
    ] as Record<string, string>[]) {
      const result = validateRow(row(bad));
      expect(result.ok, JSON.stringify(bad)).toBe(false);
      if (!result.ok) expect(result.reason).toBeTruthy();
    }
  });
});
