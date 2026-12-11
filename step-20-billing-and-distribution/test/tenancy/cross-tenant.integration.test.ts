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
import { databaseForTenant, type TenantDatabases } from "../../src/db/router";
import { listOrders, type DbConfig } from "../../src/db/queries";
import { createServer } from "../../src/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { fakeBilling } from "../billing/fakes";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const sharedUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const dedicatedUrl = process.env.TEST_DEDICATED_DATABASE_URL;
const connectorUrl = process.env.TEST_CONNECTOR_DATABASE_URL;

const maybe = sharedUrl ? describe : describe.skip;

const A = "tenancy-a";
const B = "tenancy-b";
const ORDER_A = "TENANCY-A-1";
const ORDER_B = "TENANCY-B-1";

const ctxA: TenantContext = {
  orgId: A,
  userId: "user-a",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-a",
};
const ctxB: TenantContext = {
  orgId: B,
  userId: "user-b",
  role: "admin",
  tier: dedicatedUrl ? "enterprise" : "shared",
  databaseBinding: dedicatedUrl ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE",
  requestId: "req-b",
};

const databases: TenantDatabases = {
  HYPERDRIVE: { connectionString: sharedUrl as string },
  ...(dedicatedUrl ? { HYPERDRIVE_ENTERPRISE: { connectionString: dedicatedUrl } } : {}),
};

function dbFor(ctx: TenantContext): DbConfig {
  const database = databaseForTenant(ctx, databases);
  return { databaseUrl: database.connectionString, orgId: ctx.orgId };
}

async function seedCompany(ctx: TenantContext, orderId: string, marker: string): Promise<void> {
  const db = dbFor(ctx);
  await forTenant({ connectionString: db.databaseUrl, orgId: ctx.orgId }, async (client) => {
    await client.query("DELETE FROM sales.company_settings WHERE org_id = $1", [ctx.orgId]);
    await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [ctx.orgId]);
    await client.query("DELETE FROM sales.orders WHERE org_id = $1", [ctx.orgId]);
    await client.query("DELETE FROM sales.products WHERE org_id = $1", [ctx.orgId]);
    await client.query("DELETE FROM sales.categories WHERE org_id = $1", [ctx.orgId]);
    await client.query("DELETE FROM sales.customers WHERE org_id = $1", [ctx.orgId]);

    await client.query(
      `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
       VALUES ($1, 9001, $2, $3, 'Tenant City')`,
      [ctx.orgId, `${marker} Customer`, `${ctx.orgId}@example.com`],
    );
    await client.query(
      `INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, 9001, $2)`,
      [ctx.orgId, `${marker} Category`],
    );
    await client.query(
      `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
       VALUES ($1, 9001, $2, 9001, 100)`,
      [ctx.orgId, `${marker} Product`],
    );
    await client.query(
      `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
       VALUES ($1, $2, '2025-06-01', 9001, 'Cash', 'Tenant Rep')`,
      [ctx.orgId, orderId],
    );
    await client.query(
      `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
       VALUES ($1, $2, 9001, 2, 100)`,
      [ctx.orgId, orderId],
    );
  });
}

async function cleanup(): Promise<void> {
  for (const ctx of [ctxA, ctxB]) {
    try {
      const db = dbFor(ctx);
      await forTenant({ connectionString: db.databaseUrl, orgId: ctx.orgId }, async (client) => {
        await client.query("DELETE FROM sales.company_settings WHERE org_id = $1", [ctx.orgId]);
        await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [ctx.orgId]);
        await client.query("DELETE FROM sales.orders WHERE org_id = $1", [ctx.orgId]);
        await client.query("DELETE FROM sales.products WHERE org_id = $1", [ctx.orgId]);
        await client.query("DELETE FROM sales.categories WHERE org_id = $1", [ctx.orgId]);
        await client.query("DELETE FROM sales.customers WHERE org_id = $1", [ctx.orgId]);
      });
    } catch {
      // Best effort: the test database may already be gone.
    }
  }
}

const memorySettings: SettingsCache & { entries: Map<string, string> } = (() => {
  const entries = new Map<string, string>();
  return {
    entries,
    async get(key) {
      return entries.get(key) ?? null;
    },
    async put(key, value) {
      entries.set(key, value);
    },
    async delete(key) {
      entries.delete(key);
    },
  };
})();

const unusedDirectory = {} as CompanyDirectory;
const unusedD1 = {} as D1Database;

maybe("cross-tenant suite (real Postgres)", () => {
  beforeAll(async () => {
    const migrationsDir = path.resolve(process.cwd(), "db/migrations");
    await runMigrations(sharedUrl as string, migrationsDir);
    if (dedicatedUrl) await runMigrations(dedicatedUrl, migrationsDir);
    await seedCompany(ctxA, ORDER_A, "Alpha");
    await seedCompany(ctxB, ORDER_B, "Bravo");
  }, 180_000);

  afterAll(cleanup);

  it("routes a shared company to the shared database", () => {
    expect(databaseForTenant(ctxA, databases).binding).toBe("HYPERDRIVE");
  });

  it("routes an enterprise company to its own database", () => {
    if (!dedicatedUrl) {
      // No dedicated database configured: the company is a shared tenant.
      expect(databaseForTenant(ctxB, databases).binding).toBe("HYPERDRIVE");
      return;
    }
    expect(databaseForTenant(ctxB, databases).binding).toBe("HYPERDRIVE_ENTERPRISE");
    expect(databaseForTenant(ctxB, databases).connectionString).toBe(dedicatedUrl);
  });

  it("does not return another company's order for a guessed order ID", async () => {
    const guessed = await listOrders(dbFor(ctxA), { orderId: ORDER_B });
    expect(guessed.orders).toEqual([]);
  });

  it("does not let an enterprise company see a shared company's order", async () => {
    if (!dedicatedUrl) return;
    const guessed = await listOrders(dbFor(ctxB), { orderId: ORDER_A });
    expect(guessed.orders).toEqual([]);
  });

  it("still blocks an unfiltered query with row-level security", async () => {
    const url = connectorUrl ?? (sharedUrl as string);
    const rows = await withPgClient(url, async (client) => {
      if (!connectorUrl) await client.query("SET ROLE app_connector");
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [A]);
        // The WHERE clause is deliberately removed: RLS must still filter.
        const res = await client.query<{ org_id: string }>("SELECT org_id FROM sales.orders");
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
      databases,
      settingsCache: memorySettings,
      directory: unusedDirectory,
      // This test only reads a resource; the event, draft and background
      // tools are registered but not exercised.
      userState: {} as never,
      embeddingEnv: { EMBEDDER: "test" },
      importQueue: { send: async () => ({}) } as never,
      salesReportWorkflow: {} as never,
      billing: fakeBilling(ctxA).billing,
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
    } finally {
      await client.close();
    }
  });
});
