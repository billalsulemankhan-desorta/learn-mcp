import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import type { Client } from "pg";
import dotenv from "dotenv";
import { runMigrations } from "../src/db/migrate.js";
import { withPgClient } from "../src/db/pg.js";
import { forTenant } from "../src/db/tenant.js";
import {
  listProducts,
  listPurchaseOrders,
  listStockLevels,
  getPurchaseOrder,
  type DbConfig,
} from "../src/db/inventory.js";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const ownerUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const connectorUrl = process.env.TEST_CONNECTOR_DATABASE_URL;

const maybe = ownerUrl ? describe : describe.skip;

const A = "matrix-a";
const B = "matrix-b";
const A_MARKER = "Matrix Alpha";
const B_MARKER = "Matrix Bravo";
const PO_A = "PO-MATRIX-A";
const PO_B = "PO-MATRIX-B";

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

async function seedCompany(orgId: string, marker: string, poId: string): Promise<void> {
  await withTenant(ownerUrl as string, orgId, async (client) => {
    await client.query("DELETE FROM inventory.audit_log WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.import_rows WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.imports WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.purchase_order_items WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.purchase_orders WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.stock_movements WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.products WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.suppliers WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.company_settings WHERE org_id = $1", [orgId]);

    await client.query(
      `INSERT INTO inventory.suppliers (org_id, supplier_id, supplier_name, lead_time_days)
       VALUES ($1, 9001, $2, 5)`,
      [orgId, `${marker} Supplier`],
    );
    await client.query(
      `INSERT INTO inventory.products
         (org_id, product_id, sku, product_name, category, reorder_point, reorder_quantity, cost_price, sale_price, supplier_id)
       VALUES ($1, 9001, $2, $3, 'Matrix', 10, 20, 100, 150, 9001)`,
      [orgId, `${orgId}-SKU`, `${marker} Product`],
    );
    await client.query(
      `INSERT INTO inventory.stock_movements
         (org_id, product_id, movement_type, quantity, reason, created_by)
       VALUES ($1, 9001, 'receive', 7, $2, 'matrix')`,
      [orgId, `${marker} opening`],
    );
    await client.query(
      `INSERT INTO inventory.purchase_orders
         (org_id, po_id, supplier_id, status, notes, created_by)
       VALUES ($1, $2, 9001, 'pending_approval', $3, 'matrix')`,
      [orgId, poId, `${marker} order`],
    );
    await client.query(
      `INSERT INTO inventory.purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
       VALUES ($1, $2, 9001, 3, 100)`,
      [orgId, poId],
    );
    await client.query(
      `INSERT INTO inventory.company_settings (org_id, currency, reorder_rules)
       VALUES ($1, 'PKR', $2)`,
      [orgId, `${marker} rules`],
    );
    await client.query(
      `INSERT INTO inventory.imports (org_id, import_id, kind, created_by, total_rows)
       VALUES ($1, $2, 'price_list', 'matrix', 1)`,
      [orgId, `import-${orgId}`],
    );
    await client.query(
      `INSERT INTO inventory.import_rows (org_id, import_id, row_number, status)
       VALUES ($1, $2, 1, 'done')`,
      [orgId, `import-${orgId}`],
    );
    await client.query(
      `INSERT INTO inventory.audit_log (org_id, audit_id, user_id, tool, ok, duration_ms)
       VALUES ($1, gen_random_uuid(), 'matrix', 'seed', true, 1)`,
      [orgId],
    );
  });
}

async function cleanup(): Promise<void> {
  for (const orgId of [A, B]) {
    try {
      await withTenant(ownerUrl as string, orgId, async (client) => {
        for (const table of [
          "audit_log",
          "import_rows",
          "imports",
          "purchase_order_items",
          "purchase_orders",
          "stock_movements",
          "products",
          "suppliers",
          "company_settings",
        ]) {
          await client.query(`DELETE FROM inventory.${table} WHERE org_id = $1`, [orgId]);
        }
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
    expect(result.applied.length + result.skipped.length).toBeGreaterThanOrEqual(5);
    await seedCompany(A, A_MARKER, PO_A);
    await seedCompany(B, B_MARKER, PO_B);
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
        "SELECT has_table_privilege(current_user, 'inventory.products', 'TRUNCATE') AS can_truncate",
      );
      expect(res.rows[0]?.can_truncate).toBe(false);
    });
  });

  it("every business table shows company A only", async () => {
    const tables = await withConnectorTenant(A, async (client) =>
      (
        await client.query<{ tablename: string }>(
          `SELECT tablename FROM pg_tables WHERE schemaname = 'inventory' ORDER BY tablename`,
        )
      ).rows,
    );
    expect(tables.length).toBeGreaterThan(0);

    for (const table of tables) {
      const rows = await withConnectorTenant(A, async (client) =>
        (await client.query(`SELECT * FROM inventory."${table.tablename}"`)).rows,
      );
      for (const row of rows as Record<string, unknown>[]) {
        expect(row.org_id, `inventory.${table.tablename} leaked a row`).toBe(A);
        expect(JSON.stringify(row)).not.toContain(B_MARKER);
        expect(JSON.stringify(row)).not.toContain("PO-MATRIX-B");
      }
    }
  });

  it("refuses a write for another company even with A's company set", async () => {
    await expect(
      withConnectorTenant(A, async (client) => {
        await client.query(
          `INSERT INTO inventory.suppliers (org_id, supplier_id, supplier_name)
           VALUES ($1, 9999, 'Planted Bug')`,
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
           AND n.nspname IN ('public', 'inventory')
           AND has_function_privilege('app_connector', p.oid, 'EXECUTE')`,
      );
      expect(functions.rows).toEqual([]);

      const views = await client.query<{ nspname: string; relname: string; relkind: string; reloptions: string[] | null }>(
        `SELECT n.nspname, c.relname, c.relkind, c.reloptions
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'inventory' AND c.relkind IN ('v', 'm')`,
      );
      expect(views.rows.length).toBeGreaterThan(0);
      for (const view of views.rows) {
        expect(view.relkind, `${view.nspname}.${view.relname} is a materialized view`).toBe("v");
        expect(view.reloptions ?? []).toContain("security_invoker=true");
      }
    });
  });

  it("the stock view is company A's, and a guessed purchase order is not found", async () => {
    const url = connectorUrl ?? (ownerUrl as string);
    const rows = await listStockLevels(dbFor(url, A), { limit: 10 });
    expect(JSON.stringify(rows)).toContain(A_MARKER);
    expect(JSON.stringify(rows)).not.toContain(B_MARKER);

    expect(await getPurchaseOrder(dbFor(url, A), PO_B)).toBeNull();
    expect((await getPurchaseOrder(dbFor(url, A), PO_A))?.po_id).toBe(PO_A);
  });

  // Tool-level checks need the real connector connection string: tools open
  // their own connections, so SET ROLE on this one would not apply to them.
  const itWithConnector = connectorUrl ? it : it.skip;
  const toolDbA = dbFor(connectorUrl ?? "", A);

  itWithConnector("tools return company A's data and never company B's", async () => {
    const products = await listProducts(toolDbA, { limit: 10 });
    expect(JSON.stringify(products)).toContain(A_MARKER);
    expect(JSON.stringify(products)).not.toContain(B_MARKER);

    const orders = await listPurchaseOrders(toolDbA, { limit: 10 });
    expect(JSON.stringify(orders)).toContain(PO_A);
    expect(JSON.stringify(orders)).not.toContain(PO_B);
  });

  itWithConnector("a created supplier is visible to A and invisible to B", async () => {
    const marker = `Created ${crypto.randomUUID().slice(0, 6)}`;
    await withTenant(ownerUrl as string, A, async (client) => {
      await client.query(
        `INSERT INTO inventory.suppliers (org_id, supplier_id, supplier_name)
         VALUES ($1, 9100, $2)`,
        [A, marker],
      );
    });
    const aList = await listProducts(toolDbA, { limit: 10 });
    expect(JSON.stringify(aList)).toContain(A_MARKER);

    const bRows = await listStockLevels(dbFor(connectorUrl as string, B), { limit: 10 });
    expect(JSON.stringify(bRows)).not.toContain(marker);
  });
});
