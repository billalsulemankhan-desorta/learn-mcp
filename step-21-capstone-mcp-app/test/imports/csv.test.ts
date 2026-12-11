import { describe, expect, it } from "vitest";
import {
  IMPORT_COLUMNS,
  MAX_IMPORT_BYTES,
  parseStockCsv,
  validateRow,
} from "../../src/imports/csv";

const priceHeader = IMPORT_COLUMNS.price_list.join(",");
const countHeader = IMPORT_COLUMNS.stock_count.join(",");

describe("import CSV", () => {
  it("accepts the exact header per kind and quotes fields", () => {
    const parsed = parseStockCsv(`${priceHeader}\nRICE-5KG,1650.50`, "price_list");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].values.sku).toBe("RICE-5KG");
      expect(parsed.rows[0].rowNumber).toBe(1);
    }

    const counted = parseStockCsv(`${countHeader}\n"RICE-5KG",18`, "stock_count");
    expect(counted.ok).toBe(true);
    if (counted.ok) expect(counted.rows[0].values.counted_quantity).toBe("18");
  });

  it("rejects the other kind's header, an empty file and an oversized file", () => {
    expect(parseStockCsv(`${countHeader}\nRICE-5KG,2`, "price_list")).toMatchObject({ ok: false });
    expect(parseStockCsv(priceHeader, "price_list")).toMatchObject({ ok: false });
    expect(parseStockCsv(`x`.repeat(MAX_IMPORT_BYTES + 1), "price_list")).toMatchObject({ ok: false });
  });

  it("validates each row strictly, with a reason", () => {
    const row = (values: Record<string, string>) => ({ rowNumber: 1, values });

    expect(validateRow("price_list", row({ sku: "A", unit_cost: "12.5" })).ok).toBe(true);
    expect(validateRow("stock_count", row({ sku: "A", counted_quantity: "0" })).ok).toBe(true);

    for (const [kind, bad] of [
      ["price_list", { sku: "", unit_cost: "1" }],
      ["price_list", { sku: "A", unit_cost: "-1" }],
      ["price_list", { sku: "A", unit_cost: "abc" }],
      ["stock_count", { sku: "A", counted_quantity: "1.5" }],
      ["stock_count", { sku: "A", counted_quantity: "-2" }],
      ["stock_count", { sku: "A", counted_quantity: "" }],
    ] as const) {
      const result = validateRow(kind, row(bad as Record<string, string>));
      expect(result.ok, JSON.stringify(bad)).toBe(false);
      if (!result.ok) expect(result.reason).toBeTruthy();
    }
  });
});
