import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import dotenv from "dotenv";
import type { D1Database } from "@cloudflare/workers-types";
import { Client as McpClient } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { runMigrations } from "../../src/db/migrate";
import { withPgClient } from "../../src/db/pg";
import { forTenant } from "../../src/db/tenant";
import { getPurchaseOrder, listStockLevels, type DbConfig } from "../../src/db/inventory";
import { createServer } from "../../src/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const sharedUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const connectorUrl = process.env.TEST_CONNECTOR_DATABASE_URL;

const maybe = sharedUrl ? describe : describe.skip;

const A = "tenancy-a";
const B = "tenancy-b";
const PO_A = "PO-TENANCY-A";
const PO_B = "PO-TENANCY-B";
const MARKER_A = "Tenancy Alpha";
const MARKER_B = "Tenancy Bravo";

const ctxA: TenantContext = {
  orgId: A,
  userId: "user-a",
  role: "admin",
  requestId: "req-a",
};

function dbFor(orgId: string): DbConfig {
  return { databaseUrl: connectorUrl ?? (sharedUrl as string), orgId };
}

async function seedCompany(orgId: string, marker: string, poId: string): Promise<void> {
  await forTenant({ connectionString: sharedUrl as string, orgId }, async (client) => {
    await client.query("DELETE FROM inventory.audit_log WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.purchase_order_items WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.purchase_orders WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.stock_movements WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.products WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.suppliers WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM inventory.company_settings WHERE org_id = $1", [orgId]);

    await client.query(
      `INSERT INTO inventory.suppliers (org_id, supplier_id, supplier_name)
       VALUES ($1, 9001, $2)`,
      [orgId, `${marker} Supplier`],
    );
    await client.query(
      `INSERT INTO inventory.products
         (org_id, product_id, sku, product_name, category, reorder_point, reorder_quantity, cost_price, sale_price, supplier_id)
       VALUES ($1, 9001, $2, $3, 'Tenant', 10, 20, 100, 150, 9001)`,
      [orgId, `${orgId}-SKU`, `${marker} Product`],
    );
    await client.query(
      `INSERT INTO inventory.stock_movements
         (org_id, product_id, movement_type, quantity, reason, created_by)
       VALUES ($1, 9001, 'receive', 7, $2, 'tenancy')`,
      [orgId, `${marker} opening`],
    );
    await client.query(
      `INSERT INTO inventory.purchase_orders (org_id, po_id, supplier_id, status, created_by)
       VALUES ($1, $2, 9001, 'pending_approval', 'tenancy')`,
      [orgId, poId],
    );
    await client.query(
      `INSERT INTO inventory.purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
       VALUES ($1, $2, 9001, 3, 100)`,
      [orgId, poId],
    );
    await client.query(
      `INSERT INTO inventory.company_settings (org_id, currency) VALUES ($1, 'PKR')`,
      [orgId],
    );
  });
}

async function cleanup(): Promise<void> {
  for (const orgId of [A, B]) {
    try {
      await forTenant({ connectionString: sharedUrl as string, orgId }, async (client) => {
        await client.query("DELETE FROM inventory.audit_log WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.purchase_order_items WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.purchase_orders WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.stock_movements WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.products WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.suppliers WHERE org_id = $1", [orgId]);
        await client.query("DELETE FROM inventory.company_settings WHERE org_id = $1", [orgId]);
      });
    } catch {
      // Best effort: the test database may already be gone.
    }
  }
}

const memorySettings: SettingsCache = {
  async get() {
    return null;
  },
  async put() {},
  async delete() {},
};

const unusedDirectory = {} as CompanyDirectory;
const unusedD1 = {} as D1Database;

maybe("cross-tenant suite (real Postgres)", () => {
  beforeAll(async () => {
    await runMigrations(sharedUrl as string, path.resolve(process.cwd(), "db/migrations"));
    await seedCompany(A, MARKER_A, PO_A);
    await seedCompany(B, MARKER_B, PO_B);
  }, 180_000);

  afterAll(cleanup);

  it("does not return another company's purchase order for a guessed id", async () => {
    expect(await getPurchaseOrder(dbFor(A), PO_B)).toBeNull();
    expect((await getPurchaseOrder(dbFor(A), PO_A))?.po_id).toBe(PO_A);
  });

  it("does not return another company's stock rows", async () => {
    const rows = await listStockLevels(dbFor(A), { limit: 50 });
    expect(JSON.stringify(rows)).toContain(MARKER_A);
    expect(JSON.stringify(rows)).not.toContain(MARKER_B);
  });

  it("still blocks an unfiltered query with row-level security", async () => {
    const url = connectorUrl ?? (sharedUrl as string);
    const rows = await withPgClient(url, async (client) => {
      if (!connectorUrl) await client.query("SET ROLE app_connector");
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [A]);
        // The WHERE clause is deliberately removed: RLS must still filter.
        const res = await client.query<{ org_id: string }>("SELECT org_id FROM inventory.products");
        return res.rows;
      } finally {
        await client.query("ROLLBACK");
        if (!connectorUrl) await client.query("RESET ROLE").catch(() => {});
      }
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.org_id).toBe(A);
  });

  it("serves company://settings for the caller and no guessed company URI", async () => {
    const server = createServer({
      authCtx: ctxA,
      db: unusedD1,
      databaseUrl: connectorUrl ?? (sharedUrl as string),
      settingsCache: memorySettings,
      directory: unusedDirectory,
      // This test reads a resource and one read-only tool; the draft and
      // background tools are registered but not exercised.
      userState: {} as never,
      importQueue: { sendBatch: async () => [] } as never,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new McpClient({ name: "tenancy-test", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const own = await client.readResource({ uri: "company://settings" });
      const first = own.contents[0];
      const text = first && "text" in first ? first.text : "";
      expect(JSON.parse(text)).toMatchObject({ org_id: A });

      await expect(client.readResource({ uri: `company://${B}/settings` })).rejects.toThrow();

      // The whole MCP path, not just the query layer: the tool sees A only.
      const products = await client.callTool({ name: "list_products", arguments: {} });
      expect(JSON.stringify(products)).toContain(MARKER_A);
      expect(JSON.stringify(products)).not.toContain(MARKER_B);
    } finally {
      await client.close();
    }
  });
});
