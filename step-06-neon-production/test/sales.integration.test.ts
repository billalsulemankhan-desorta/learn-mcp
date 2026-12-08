import "dotenv/config";
import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { runMigrations } from "../src/db/migrate.js";
import { forTenant } from "../src/db/tenant.js";
import { answerBusinessQuestion, compareDesigns, describeSchema } from "../src/db/queries.js";
import dotenv from "dotenv";

// Load .dev.vars if present (wrangler-style local secrets file).
dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

/** A placeholder from .dev.vars.example is not a configured database. */
function configuredDatabaseUrl(): string | undefined {
  const raw = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!raw || /YOUR-NEON-HOST|USER:PASSWORD|<[^>]+>/.test(raw)) return undefined;
  return raw;
}

const connectionString = configuredDatabaseUrl();

// These are REAL integration tests against a real Postgres/Neon database (no mocks).
// They are skipped unless a connection string is provided.
const maybe = connectionString ? describe : describe.skip;

maybe("sales schema (real Postgres)", () => {
  const db = { databaseUrl: connectionString as string, orgId: "demo" };

  beforeAll(async () => {
    const migrationsDir = path.resolve(process.cwd(), "db/migrations");
    const result = await runMigrations(db.databaseUrl, migrationsDir);
    // Either freshly applied or already applied; both are fine.
    expect(result.applied.length + result.skipped.length).toBeGreaterThanOrEqual(6);
  }, 60000);

  it("applies migrations and exposes normalized tables", async () => {
    const tables = await describeSchema(db);
    const names = tables.map((t) => `${t.schema}.${t.name}`);
    expect(names).toContain("staging.flat_sales");
    expect(names).toContain("sales.customers");
    expect(names).toContain("sales.categories");
    expect(names).toContain("sales.products");
    expect(names).toContain("sales.orders");
    expect(names).toContain("sales.order_items");
  });

  it("enforces 3NF: categories are a separate table (no category column on products)", async () => {
    const tables = await describeSchema(db);
    const products = tables.find((t) => t.schema === "sales" && t.name === "products");
    expect(products).toBeTruthy();
    const colNames = (products?.columns ?? []).map((c) => c.column_name);
    expect(colNames).toContain("category_id");
    expect(colNames).not.toContain("product_category");
    expect(colNames).not.toContain("category_name");
  });

  it("keeps unit_price on order_items as a copy-on-purpose (sale price)", async () => {
    const tables = await describeSchema(db);
    const items = tables.find((t) => t.schema === "sales" && t.name === "order_items");
    const colNames = (items?.columns ?? []).map((c) => c.column_name);
    expect(colNames).toContain("unit_price");
    expect(colNames).toContain("line_total");
  });

  it("answers monthly_revenue with real aggregated rows", async () => {
    const res = await answerBusinessQuestion(db, "monthly_revenue");
    expect(res.question).toBe("monthly_revenue");
    expect(res.rows.length).toBeGreaterThan(0);
    const row = res.rows[0] as { month: string; revenue: string; orders: number };
    expect(row.month).toMatch(/^\d{4}-\d{2}$/);
    expect(Number(row.revenue)).toBeGreaterThan(0);
  });

  it("answers top_products and best_customers", async () => {
    const top = await answerBusinessQuestion(db, "top_products");
    expect(top.rows.length).toBeGreaterThan(0);
    const best = await answerBusinessQuestion(db, "best_customers");
    expect(best.rows.length).toBeGreaterThan(0);
    const topRow = top.rows[0] as { product_name: string; revenue: string };
    expect(topRow.product_name).toBeTruthy();
    expect(Number(topRow.revenue)).toBeGreaterThan(0);
  });

  it("compare_designs shows the Karachi Foods city update anomaly in flat vs normalized", async () => {
    const cmp = await compareDesigns(db, "customer_city");
    // Flat table has two city values for Karachi Foods (the drifted row).
    const flatCities = (cmp.flat.rows as Array<{ customer_city: string }>).map((r) => r.customer_city);
    expect(flatCities).toContain("Karachi");
    expect(flatCities.some((c) => c.toLowerCase().includes("saddar"))).toBe(true);
    // Normalized has a single canonical row.
    expect(cmp.normalized.rowCount).toBe(1);
  });

  it("scopes data by org_id (no cross-tenant leak)", async () => {
    // Create an isolated org, seed it, confirm it sees only its own rows.
    const otherOrg = `test_org_${Date.now()}`;
    await forTenant({ connectionString: db.databaseUrl, orgId: otherOrg }, async (client) => {
      await client.query(`INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
        VALUES ($1, 1, 'Solo Co', 'solo@example.com', 'Lahore')`, [otherOrg]);
      await client.query(`INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, 1, 'TestCat')`, [otherOrg]);
      await client.query(`INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
        VALUES ($1, 1, 'Test Product', 1, 100)`, [otherOrg]);
      await client.query(`INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
        VALUES ($1, 'T-001', '2025-06-01', 1, 'Cash', 'Test')`, [otherOrg]);
      await client.query(`INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
        VALUES ($1, 'T-001', 1, 2, 100)`, [otherOrg]);
    });

    try {
      const other = await answerBusinessQuestion({ databaseUrl: db.databaseUrl, orgId: otherOrg }, "best_customers");
      expect(other.rows.length).toBe(1);
      const row = other.rows[0] as { customer_name: string; total_spend: string };
      expect(row.customer_name).toBe("Solo Co");
      expect(Number(row.total_spend)).toBe(200);

      // demo org must not see Solo Co
      const demo = await answerBusinessQuestion(db, "best_customers");
      const names = (demo.rows as Array<{ customer_name: string }>).map((r) => r.customer_name);
      expect(names).not.toContain("Solo Co");
    } finally {
      // clean up the throwaway org
      await forTenant({ connectionString: db.databaseUrl, orgId: otherOrg }, async (client) => {
        await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [otherOrg]);
        await client.query("DELETE FROM sales.orders WHERE org_id = $1", [otherOrg]);
        await client.query("DELETE FROM sales.products WHERE org_id = $1", [otherOrg]);
        await client.query("DELETE FROM sales.categories WHERE org_id = $1", [otherOrg]);
        await client.query("DELETE FROM sales.customers WHERE org_id = $1", [otherOrg]);
      });
    }
  });
});
