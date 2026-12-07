import "dotenv/config";
import { withPgClient } from "../src/db/pg.js";
import path from "node:path";

/**
 * Copy the demo company's normalized sales data into a target company (org_id).
 * Usage: npm run seed:company -- --org <your-org-id>
 *
 * Where to find <your-org-id>: it is the Better Auth organization id for the
 * company you sign in with. List your organizations from the step-05 D1 auth DB:
 *
 *   npx wrangler d1 execute learn-mcp-step-05-auth --remote \
 *     --command "SELECT id, name, slug FROM organization;"
 *
 * (Omit --remote to read the local D1 copy.)
 */
async function main() {
  if (!process.env.DATABASE_URL) {
    const dotenv = await import("dotenv");
    dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set. Put it in .dev.vars or your environment (never commit it).");
    process.exit(1);
  }

  const orgFlagIndex = process.argv.indexOf("--org");
  const orgId = orgFlagIndex >= 0 ? process.argv[orgFlagIndex + 1] : undefined;
  if (!orgId) {
    console.error(
      [
        "Usage: npm run seed:company -- --org <your-org-id>",
        "",
        "Find your organization id in the step-05 D1 auth database:",
        '  npx wrangler d1 execute learn-mcp-step-05-auth --remote --command "SELECT id, name, slug FROM organization;"',
        "Pass the id of the company you want to see the demo sales data in.",
      ].join("\n"),
    );
    process.exit(1);
  }
  if (orgId === "demo") {
    console.error("Target org must not be 'demo' (that is where the sample data already lives).");
    process.exit(1);
  }

  await withPgClient(connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      // Fail with a clear message if the migrations have not run yet.
      const demo = await client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM sales.customers WHERE org_id = 'demo'",
      );
      if (Number(demo.rows[0]?.count ?? 0) === 0) {
        throw new Error(
          "No demo data found. Run `npm run migrate` against this database first.",
        );
      }

      // Wipe any existing data for this org (idempotent re-seed).
      await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.orders WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.products WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.categories WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.customers WHERE org_id = $1", [orgId]);

      // Copy demo rows, re-keying to the target org.
      await client.query(
        `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city, created_at)
         SELECT $1, customer_id, customer_name, customer_email, customer_city, created_at
         FROM sales.customers WHERE org_id = 'demo'`,
        [orgId],
      );
      await client.query(
        `INSERT INTO sales.categories (org_id, category_id, category_name)
         SELECT $1, category_id, category_name FROM sales.categories WHERE org_id = 'demo'`,
        [orgId],
      );
      await client.query(
        `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
         SELECT $1, product_id, product_name, category_id, catalog_price
         FROM sales.products WHERE org_id = 'demo'`,
        [orgId],
      );
      await client.query(
        `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
         SELECT $1, order_id, order_date, customer_id, payment_method, sales_rep
         FROM sales.orders WHERE org_id = 'demo'`,
        [orgId],
      );
      await client.query(
        `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
         SELECT $1, order_id, product_id, quantity, unit_price
         FROM sales.order_items WHERE org_id = 'demo'`,
        [orgId],
      );

      await client.query("COMMIT");

      const counts = await client.query<{
        customers: string;
        categories: string;
        products: string;
        orders: string;
        order_items: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM sales.customers   WHERE org_id = $1) AS customers,
           (SELECT count(*)::text FROM sales.categories  WHERE org_id = $1) AS categories,
           (SELECT count(*)::text FROM sales.products    WHERE org_id = $1) AS products,
           (SELECT count(*)::text FROM sales.orders      WHERE org_id = $1) AS orders,
           (SELECT count(*)::text FROM sales.order_items WHERE org_id = $1) AS order_items`,
        [orgId],
      );
      const c = counts.rows[0];
      console.log(
        `Seeded demo sales data into org '${orgId}': ` +
          `${c.customers} customers, ${c.categories} categories, ${c.products} products, ` +
          `${c.orders} orders, ${c.order_items} order items.`,
      );
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  });
}

main().catch((err) => {
  console.error("Seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
