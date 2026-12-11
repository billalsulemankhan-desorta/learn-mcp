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

function fakeD1(
  row: { role: string; tier: string; database_binding: string } | null,
): D1Database {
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

function env(member: { role: string; tier: string; database_binding: string } | null): ImportConsumerEnv {
  return {
    DATABASE_URL: connectionString,
    learn_mcp_step_20_auth: fakeD1(member),
    // The counter is a Durable Object in the Worker; here it starts empty.
    COMPANY_USAGE: {
      idFromName: (name: string) => name,
      get: () => ({
        snapshot: async (month: string, limit: number) => ({
          month,
          used: 0,
          limit,
          remaining: limit,
          allowed: true,
        }),
      }),
    },
  } as unknown as ImportConsumerEnv;
}

function message(importId: string, rows: ImportMessage["rows"]): ImportMessage {
  return { orgId: ORG, userId: USER, requestId: "req-1", importId, rows };
}

async function seedCatalog(): Promise<void> {
  await forTenant({ connectionString: connectionString as string, orgId: ORG }, async (client) => {
    await client.query("DELETE FROM sales.import_rows WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.imports WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.orders WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.products WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.categories WHERE org_id = $1", [ORG]);
    await client.query("DELETE FROM sales.customers WHERE org_id = $1", [ORG]);
    await client.query(
      `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
       VALUES ($1, 1, 'Import Co', 'import@example.com', 'Lahore')`,
      [ORG],
    );
    await client.query(
      `INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, 1, 'Grains')`,
      [ORG],
    );
    await client.query(
      `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
       VALUES ($1, 1, 'Imported Rice', 1, 100)`,
      [ORG],
    );
  });
}

const rows = [
  {
    rowNumber: 1,
    values: {
      order_date: "2025-06-01",
      customer_email: "import@example.com",
      payment_method: "Cash",
      sales_rep: "Ayesha",
      product_name: "Imported Rice",
      quantity: "2",
    },
  },
  {
    rowNumber: 2,
    values: {
      order_date: "2025-06-02",
      customer_email: "import@example.com",
      payment_method: "Cash",
      sales_rep: "Ayesha",
      product_name: "Does Not Exist",
      quantity: "1",
    },
  },
];

maybe("import consumer (real Postgres)", () => {
  beforeAll(async () => {
    await runMigrations(connectionString as string, path.resolve(process.cwd(), "db/migrations"));
    await seedCatalog();
  }, 180_000);

  it("writes valid rows, reports bad ones and is idempotent on retry", async () => {
    const importId = "import-retry";
    const db = { databaseUrl: connectionString as string, orgId: ORG };
    await createImport(db, { importId, userId: USER, totalRows: rows.length });

    await processImportMessage(env({ role: "admin", tier: "shared", database_binding: "HYPERDRIVE" }), message(importId, rows));
    const first = await getImport(db, importId);
    expect(first).toMatchObject({ status: "completed", done_rows: 1, failed_rows: 1 });

    // At-least-once delivery: the same message arrives again.
    await processImportMessage(env({ role: "admin", tier: "shared", database_binding: "HYPERDRIVE" }), message(importId, rows));
    const second = await getImport(db, importId);
    expect(second).toMatchObject({ done_rows: 1, failed_rows: 1 });

    const orders = await forTenant({ connectionString: connectionString as string, orgId: ORG }, async (client) =>
      (await client.query("SELECT order_id FROM sales.orders WHERE org_id = $1", [ORG])).rows,
    );
    expect(orders).toHaveLength(1);
  });

  it("refuses the rest of an import after the user is removed", async () => {
    const importId = "import-removed";
    const db = { databaseUrl: connectionString as string, orgId: ORG };
    await createImport(db, { importId, userId: USER, totalRows: rows.length });

    // The member row is gone: the token is still valid but the user is not.
    await processImportMessage(env(null), message(importId, rows));

    const record = await getImport(db, importId);
    expect(record?.status).toBe("refused");
    expect(record?.reason).toMatch(/not a member/i);

    const imported = await forTenant({ connectionString: connectionString as string, orgId: ORG }, async (client) =>
      (await client.query("SELECT count(*)::int AS n FROM sales.orders WHERE org_id = $1 AND order_id LIKE 'IMP-%'", [ORG])).rows[0].n,
    );
    // Only the one order from the previous test exists; the refused rows wrote nothing new.
    expect(imported).toBe(1);
  });
});

