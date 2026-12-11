import "dotenv/config";
import { withPgClient, type DataEnv } from "../src/db/pg.js";
import path from "node:path";

/**
 * Copy the demo company's sales data (normalized tables + the flat import)
 * into a target company (org_id).
 *
 * Usage: npm run seed:company -- --org <your-org-id>
 *
 * Where to find <your-org-id>: it is the Better Auth organization id for the
 * company you sign in with. List your organizations from the step-11 D1 auth DB:
 *
 *   npx wrangler d1 execute learn-mcp-step-11-auth --remote \
 *     --command "SELECT id, name, slug FROM organization;"
 *
 * Row-level security is forced on every table, so this script sets the company
 * per transaction exactly like the tools: first 'demo' to read the sample,
 * then the target company to write its copy.
 */
async function main() {
  const dotenv = await import("dotenv");
  dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });
  const connectionString = (process.env as DataEnv).DATABASE_URL;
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
        "Find your organization id in the step-11 D1 auth database:",
        '  npx wrangler d1 execute learn-mcp-step-11-auth --remote --command "SELECT id, name, slug FROM organization;"',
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
      // 1. Read the demo company's rows with the company set to demo.
      await client.query("SELECT set_config('app.tenant_id', 'demo', true)");

      const demo = await client.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM sales.customers WHERE org_id = 'demo'",
      );
      if (Number(demo.rows[0]?.count ?? 0) === 0) {
        throw new Error("No demo data found. Run `npm run migrate` against this database first.");
      }

      const customers = (
        await client.query(
          "SELECT customer_id, customer_name, customer_email, customer_city, created_at FROM sales.customers WHERE org_id = 'demo' ORDER BY customer_id",
        )
      ).rows;
      const categories = (
        await client.query(
          "SELECT category_id, category_name FROM sales.categories WHERE org_id = 'demo' ORDER BY category_id",
        )
      ).rows;
      const products = (
        await client.query(
          "SELECT product_id, product_name, category_id, catalog_price FROM sales.products WHERE org_id = 'demo' ORDER BY product_id",
        )
      ).rows;
      const orders = (
        await client.query(
          "SELECT order_id, order_date, customer_id, payment_method, sales_rep FROM sales.orders WHERE org_id = 'demo' ORDER BY order_id",
        )
      ).rows;
      const orderItems = (
        await client.query(
          "SELECT order_id, product_id, quantity, unit_price FROM sales.order_items WHERE org_id = 'demo' ORDER BY order_id, product_id",
        )
      ).rows;
      const flatRows = (
        await client.query(
          "SELECT row_id, order_id, order_date, customer_name, customer_email, customer_city, product_name, product_category, unit_price, quantity, payment_method, sales_rep FROM staging.flat_sales WHERE org_id = 'demo' ORDER BY row_id",
        )
      ).rows;

      // 2. Switch the transaction to the target company and write its copy.
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);

      await client.query("DELETE FROM sales.order_items WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.orders WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.products WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.categories WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.customers WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [orgId]);

      for (const row of customers as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [orgId, row.customer_id, row.customer_name, row.customer_email, row.customer_city, row.created_at],
        );
      }
      for (const row of categories as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, $2, $3)`,
          [orgId, row.category_id, row.category_name],
        );
      }
      for (const row of products as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
           VALUES ($1, $2, $3, $4, $5)`,
          [orgId, row.product_id, row.product_name, row.category_id, row.catalog_price],
        );
      }
      for (const row of orders as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [orgId, row.order_id, row.order_date, row.customer_id, row.payment_method, row.sales_rep],
        );
      }
      for (const row of orderItems as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
           VALUES ($1, $2, $3, $4, $5)`,
          [orgId, row.order_id, row.product_id, row.quantity, row.unit_price],
        );
      }
      for (const row of flatRows as Record<string, unknown>[]) {
        await client.query(
          `INSERT INTO staging.flat_sales
             (org_id, row_id, order_id, order_date, customer_name, customer_email, customer_city,
              product_name, product_category, unit_price, quantity, payment_method, sales_rep)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            orgId,
            row.row_id,
            row.order_id,
            row.order_date,
            row.customer_name,
            row.customer_email,
            row.customer_city,
            row.product_name,
            row.product_category,
            row.unit_price,
            row.quantity,
            row.payment_method,
            row.sales_rep,
          ],
        );
      }

      const counts = await client.query<{
        customers: string;
        categories: string;
        products: string;
        orders: string;
        order_items: string;
        flat_rows: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM sales.customers   WHERE org_id = $1) AS customers,
           (SELECT count(*)::text FROM sales.categories  WHERE org_id = $1) AS categories,
           (SELECT count(*)::text FROM sales.products    WHERE org_id = $1) AS products,
           (SELECT count(*)::text FROM sales.orders      WHERE org_id = $1) AS orders,
           (SELECT count(*)::text FROM sales.order_items WHERE org_id = $1) AS order_items,
           (SELECT count(*)::text FROM staging.flat_sales WHERE org_id = $1) AS flat_rows`,
        [orgId],
      );

      await client.query("COMMIT");

      const c = counts.rows[0];
      console.log(
        `Seeded demo sales data into org '${orgId}': ` +
          `${c.customers} customers, ${c.categories} categories, ${c.products} products, ` +
          `${c.orders} orders, ${c.order_items} order items, ${c.flat_rows} flat rows.`,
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

