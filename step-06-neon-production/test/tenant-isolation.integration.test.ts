import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { Client } from "pg";
import dotenv from "dotenv";
import { runMigrations } from "../src/db/migrate.js";
import { withPgClient } from "../src/db/pg.js";
import { forTenant } from "../src/db/tenant.js";
import {
  answerBusinessQuestion,
  createOrder,
  describeSchema,
  getSalesSummary,
  listOrders,
  type DbConfig,
} from "../src/db/queries.js";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

/** A placeholder from .dev.vars.example is not a configured database. */
function configuredDatabaseUrl(): string | undefined {
  const raw = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!raw || /YOUR-NEON-HOST|USER:PASSWORD|<[^>]+>/.test(raw)) return undefined;
  return raw;
}

const ownerUrl = configuredDatabaseUrl();
const connectorUrl = process.env.TEST_CONNECTOR_DATABASE_URL;

const maybe = ownerUrl ? describe : describe.skip;

const A = "matrix-a";
const B = "matrix-b";
const A_MARKER = "Matrix Alpha";
const B_MARKER = "Matrix Bravo";

function dbFor(connectionString: string, orgId: string): DbConfig {
  return { databaseUrl: connectionString, orgId };
}

async function withTenant<T>(
  connectionString: string,
  orgId: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return forTenant({ connectionString, orgId }, fn);
}

/**
 * The real connector role is the only role that proves RLS. If the caller did
 * not supply its connection string, fall back to SET ROLE on the owner
 * connection (enough for the table checks, not for the tool checks).
 */
async function withConnectorTenant<T>(
  orgId: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const url = connectorUrl ?? (ownerUrl as string);
  return withPgClient(url, async (client) => {
    if (!connectorUrl) await client.query("SET ROLE app_connector");
    await client.query("BEGIN");
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      if (!connectorUrl) await client.query("RESET ROLE").catch(() => {});
    }
  });
}

async function seedCompany(orgId: string, marker: string, orderId: string): Promise<void> {
  await withTenant(ownerUrl as string, orgId, async (client) => {
    await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.orders WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.products WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.categories WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.customers WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [orgId]);

    await client.query(
      `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
       VALUES ($1, 9001, $2, $3, 'Matrix City')`,
      [orgId, marker, `${orgId}@example.com`],
    );
    await client.query(
      `INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, 9001, $2)`,
      [orgId, `${marker} Category`],
    );
    await client.query(
      `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
       VALUES ($1, 9001, $2, 9001, 100)`,
      [orgId, `${marker} Product`],
    );
    await client.query(
      `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
       VALUES ($1, $2, '2025-06-01', 9001, 'Cash', 'Matrix Rep')`,
      [orgId, orderId],
    );
    await client.query(
      `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
       VALUES ($1, $2, 9001, 2, 100)`,
      [orgId, orderId],
    );
    await client.query(
      `INSERT INTO staging.flat_sales
         (org_id, row_id, order_id, order_date, customer_name, customer_email, customer_city,
          product_name, product_category, unit_price, quantity, payment_method, sales_rep)
       VALUES ($1, 9001, $2, '2025-06-01', $3, $4, 'Matrix City',
               $5, $6, 100, 2, 'Cash', 'Matrix Rep')`,
      [orgId, orderId, marker, `${orgId}@example.com`, `${marker} Product`, `${marker} Category`],
    );
  });
}

async function cleanup(): Promise<void> {
  for (const orgId of [A, B]) {
    try {
      await withTenant(ownerUrl as string, orgId, async (client) => {
        await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM sales.orders WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM sales.products WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM sales.categories WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM sales.customers WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [orgId]);
      });
    } catch {
      // Best effort: the test database may already be gone.
    }
  }
}

maybe("tenant isolation matrix (real Postgres)", () => {
  beforeAll(async () => {
    const result = await runMigrations(
      ownerUrl as string,
      path.resolve(process.cwd(), "db/migrations"),
    );
    expect(result.applied.length + result.skipped.length).toBeGreaterThanOrEqual(6);
    await seedCompany(A, A_MARKER, "MATRIX-A-1");
    await seedCompany(B, B_MARKER, "MATRIX-B-1");
  }, 120_000);

  afterAll(cleanup);

  it("the connector role cannot bypass row-level security", async () => {
    await withConnectorTenant(A, async (client) => {
      const res = await client.query<{ rolbypassrls: boolean }>(
        "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user",
      );
      expect(res.rows[0]?.rolbypassrls).toBe(false);
    });
  });

  it("neither role may TRUNCATE a business table", async () => {
    await withConnectorTenant(A, async (client) => {
      const res = await client.query<{ can_truncate: boolean }>(
        "SELECT has_table_privilege(current_user, 'sales.orders', 'TRUNCATE') AS can_truncate",
      );
      expect(res.rows[0]?.can_truncate).toBe(false);
    });
  });

  it("every business table shows company A only", async () => {
    const tables = await withConnectorTenant(A, async (client) =>
      (
        await client.query<{ schemaname: string; tablename: string }>(
          `SELECT schemaname, tablename FROM pg_tables
           WHERE schemaname IN ('sales', 'staging') ORDER BY schemaname, tablename`,
        )
      ).rows,
    );
    expect(tables.length).toBeGreaterThan(0);

    for (const table of tables) {
      const rows = await withConnectorTenant(A, async (client) =>
        (await client.query(`SELECT * FROM "${table.schemaname}"."${table.tablename}"`)).rows,
      );
      for (const row of rows as Record<string, unknown>[]) {
        expect(row.org_id, `${table.schemaname}.${table.tablename} leaked a row`).toBe(A);
        expect(JSON.stringify(row)).not.toContain(B_MARKER);
        expect(JSON.stringify(row)).not.toContain("MATRIX-B");
      }
    }
  });

  it("refuses a write for another company even with A's company set", async () => {
    await expect(
      withConnectorTenant(A, async (client) => {
        await client.query(
          `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
           VALUES ($1, 9999, 'Planted Bug', 'planted@example.com', 'Nowhere')`,
          [B],
        );
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it("has no SECURITY DEFINER function or non-invoker view the connector could read", async () => {
    await withConnectorTenant(A, async (client) => {
      const functions = await client.query(
        `SELECT n.nspname, p.proname
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE p.prosecdef
           AND n.nspname IN ('public', 'sales', 'staging')
           AND has_function_privilege('app_connector', p.oid, 'EXECUTE')`,
      );
      expect(functions.rows).toEqual([]);

      const views = await client.query<{ nspname: string; relname: string; relkind: string; reloptions: string[] | null }>(
        `SELECT n.nspname, c.relname, c.relkind, c.reloptions
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname IN ('sales', 'staging') AND c.relkind IN ('v', 'm')`,
      );
      for (const view of views.rows) {
        expect(view.relkind, `${view.nspname}.${view.relname} is a materialized view`).toBe("v");
        expect(view.reloptions ?? []).toContain("security_invoker=true");
      }
    });
  });

  it("the same not-found message whether a customer is missing or in another company", async () => {
    const dbA = dbFor(connectorUrl ?? (ownerUrl as string), A);
    const input = {
      orderDate: "2025-06-02",
      paymentMethod: "Cash" as const,
      salesRep: "Matrix Rep",
      items: [{ productName: `${A_MARKER} Product`, quantity: 1 }],
    };

    const otherCompany = (await createOrder(dbA, {
      ...input,
      customerEmail: `${B}@example.com`,
    }).catch((err: Error) => err.message)) as string;
    const missing = (await createOrder(dbA, {
      ...input,
      customerEmail: "nobody@example.com",
    }).catch((err: Error) => err.message)) as string;

    expect(otherCompany).toMatch(/No customer with email/);
    expect(missing).toMatch(/No customer with email/);
    // The message must not reveal that the customer exists elsewhere.
    expect(otherCompany.replace(`${B}@example.com`, "")).toBe(
      missing.replace("nobody@example.com", ""),
    );
  });

  // Tool-level checks need the real connector connection string: tools open
  // their own connections, so SET ROLE on this one would not apply to them.
  const itWithConnector = connectorUrl ? it : it.skip;
  const toolDbA = dbFor(connectorUrl ?? "", A);

  itWithConnector("tools return company A's data and never company B's", async () => {
    const orders = await listOrders(toolDbA, { limit: 5 });
    expect(JSON.stringify(orders)).toContain("MATRIX-A-1");
    expect(JSON.stringify(orders)).not.toContain("MATRIX-B-1");
    expect(JSON.stringify(orders)).not.toContain(B_MARKER);

    const summary = await getSalesSummary(toolDbA, { groupBy: "customer" });
    expect(summary.rowCount).toBeGreaterThan(0);
    expect(JSON.stringify(summary)).toContain(A_MARKER);
    expect(JSON.stringify(summary)).not.toContain(B_MARKER);

    const question = await answerBusinessQuestion(toolDbA, "best_customers");
    expect(JSON.stringify(question)).toContain(A_MARKER);
    expect(JSON.stringify(question)).not.toContain(B_MARKER);

    const schema = await describeSchema(toolDbA);
    expect(schema.map((t) => `${t.schema}.${t.name}`)).toContain("sales.orders");
  });

  itWithConnector("a created order is visible to A and invisible to B", async () => {
    const created = await createOrder(toolDbA, {
      orderDate: "2025-06-03",
      customerEmail: `${A}@example.com`,
      paymentMethod: "Bank Transfer",
      salesRep: "Matrix Rep",
      items: [{ productName: `${A_MARKER} Product`, quantity: 3 }],
    });
    expect(created.items[0]?.unit_price).toBe("100.00");

    const aPage = await listOrders(toolDbA, { customer: A_MARKER });
    expect(JSON.stringify(aPage)).toContain(created.order_id);

    const bPage = await listOrders(dbFor(connectorUrl as string, B), { customer: A_MARKER });
    expect(JSON.stringify(bPage)).not.toContain(created.order_id);
  });
});
