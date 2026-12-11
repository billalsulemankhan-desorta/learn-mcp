import "dotenv/config";
import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import dotenv from "dotenv";
import type { D1Database } from "@cloudflare/workers-types";
import { runMigrations } from "../../src/db/migrate";
import { forTenant } from "../../src/db/tenant";
import { createImport, getImport } from "../../src/imports/imports";
import { processImportMessage, type ImportConsumerEnv } from "../../src/imports/consumer";
import type { ImportMessage } from "../../src/imports/imports";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const maybe = connectionString ? describe : describe.skip;

const ORG = "import-a";
const USER = "import-user";

function fakeD1(row: { role: string } | null): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return { first: async () => row };
        },
      };
    },
  } as unknown as D1Database;
}

function env(member: { role: string } | null): ImportConsumerEnv {
  return {
    DATABASE_URL: connectionString,
    learn_mcp_step_21_auth: fakeD1(member),
  } as unknown as ImportConsumerEnv;
}

function message(importId: string, rows: ImportMessage["rows"]): ImportMessage {
  return { orgId: ORG, userId: USER, requestId: "req-1", importId, kind: "price_list", rows };
}

async function seedCatalog(): Promise<void> {
  await forTenant({ connectionString: connectionString as string, orgId: ORG }, async (client) => {
    await client.query("DELETE FROM inventory.import_rows WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.imports WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.purchase_order_items WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.purchase_orders WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.stock_movements WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.products WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM inventory.suppliers WHERE org_id = $1", [ORG]);
    await client.query(
      `INSERT INTO inventory.suppliers (org_id, supplier_id, supplier_name)
       VALUES ($1, 1, 'Import Supplier')`,
      [ORG],
    );
    await client.query(
      `INSERT INTO inventory.products
         (org_id, product_id, sku, product_name, category, cost_price, supplier_id)
       VALUES ($1, 1, 'IMPORT-RICE', 'Imported Rice', 'Grains', 100, 1)`,
      [ORG],
    );
    await client.query(
      `INSERT INTO inventory.stock_movements
         (org_id, product_id, movement_type, quantity, reason, created_by)
       VALUES ($1, 1, 'receive', 10, 'seed', 'seed')`,
      [ORG],
    );
  });
}

const rows = [
  { rowNumber: 1, values: { sku: "IMPORT-RICE", unit_cost: "120" } },
  { rowNumber: 2, values: { sku: "DOES-NOT-EXIST", unit_cost: "50" } },
];

maybe("import consumer (real Postgres)", () => {
  beforeAll(async () => {
    await runMigrations(connectionString as string, path.resolve(process.cwd(), "db/migrations"));
    await seedCatalog();
  }, 180_000);

  it("applies valid rows, reports bad ones and is idempotent on retry", async () => {
    const importId = "import-retry";
    const db = { databaseUrl: connectionString as string, orgId: ORG };
    await createImport(db, { importId, userId: USER, kind: "price_list", totalRows: rows.length });

    await processImportMessage(env({ role: "admin" }), message(importId, rows));
    const first = await getImport(db, importId);
    expect(first).toMatchObject({ status: "completed", done_rows: 1, failed_rows: 1 });

    // At-least-once delivery: the same message arrives again.
    await processImportMessage(env({ role: "admin" }), message(importId, rows));
    const second = await getImport(db, importId);
    expect(second).toMatchObject({ done_rows: 1, failed_rows: 1 });

    const product = await forTenant({ connectionString: connectionString as string, orgId: ORG }, async (client) =>
      (await client.query<{ cost_price: string }>("SELECT cost_price::text AS cost_price FROM inventory.products WHERE org_id = $1 AND sku = 'IMPORT-RICE'", [ORG])).rows[0],
    );
    expect(product.cost_price).toBe("120.00");
  });

  it("refuses the rest of an import after the user is removed", async () => {
    const importId = "import-removed";
    const db = { databaseUrl: connectionString as string, orgId: ORG };
    await createImport(db, { importId, userId: USER, kind: "price_list", totalRows: rows.length });

    // The member row is gone: the token is still valid but the user is not.
    await processImportMessage(env(null), message(importId, rows));

    const record = await getImport(db, importId);
    expect(record?.status).toBe("refused");
    expect(record?.reason).toMatch(/not a member/i);
  });

  it("refuses a price list from staff (a manager-only import)", async () => {
    const importId = "import-staff";
    const db = { databaseUrl: connectionString as string, orgId: ORG };
    await createImport(db, { importId, userId: USER, kind: "price_list", totalRows: 1 });

    await processImportMessage(env({ role: "member" }), message(importId, rows.slice(0, 1)));

    const record = await getImport(db, importId);
    expect(record?.status).toBe("refused");
    expect(record?.reason).toMatch(/may not import/i);
  });
});
