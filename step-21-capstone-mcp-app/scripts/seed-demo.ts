import "dotenv/config";
import path from "node:path";
import type { Client } from "pg";
import { withPgClient, type DataEnv } from "../src/db/pg.js";

/**
 * Seeds sample inventory data.
 *
 *   npm run seed:demo                  two sample companies (demo-acme, demo-bright)
 *   npm run seed:demo -- --org <id>     the Acme catalog into one company
 *
 * The org id for --org is the Better Auth organization id of a company you
 * signed in with. List them from your D1 auth database:
 *
 *   npx wrangler d1 execute learn-mcp-step-21-auth --remote \
 *     --command "SELECT id, name, slug FROM organization;"
 *
 * Row-level security is forced on every table, so this script sets the company
 * per transaction exactly like the tools do.
 */

interface SupplierSeed {
  name: string;
  email: string;
  phone: string;
  lead: number;
  terms: string;
  notes: string;
}

interface ProductSeed {
  sku: string;
  name: string;
  category: string;
  unit: string;
  reorderPoint: number;
  reorderQty: number;
  cost: number;
  sale: number;
  supplier: string;
  opening: number;
}

interface CompanySeed {
  orgId: string;
  displayName: string;
  currency: string;
  reorderRules: string;
  approverRoles: string;
  suppliers: SupplierSeed[];
  products: ProductSeed[];
}

const ACME: CompanySeed = {
  orgId: "demo-acme",
  displayName: "Acme Distributors (demo)",
  currency: "PKR",
  reorderRules:
    "Reorder when on hand is at or below the reorder point. For rice and oil, add one extra week of cover. Never order more than 30 days of cover for slow movers.",
  approverRoles: "manager (owner or admin); the owner approves anything over 100000 PKR",
  suppliers: [
    {
      name: "Karachi Wholesale",
      email: "orders@karachiwholesale.example",
      phone: "+92-21-555-0101",
      lead: 5,
      terms: "Net 30",
      notes: "Delivers on Tuesdays. Rice and oil come from here.",
    },
    {
      name: "Lahore Foods Co",
      email: "sales@lahorefoods.example",
      phone: "+92-42-555-0102",
      lead: 7,
      terms: "Net 15",
      notes: "Tea, sugar and salt. Price list changes every quarter - import it.",
    },
    {
      name: "Islamabad Household",
      email: "hello@isbhousehold.example",
      phone: "+92-51-555-0103",
      lead: 10,
      terms: "Prepaid",
      notes: "Detergent and cleaning supplies. Slow but reliable.",
    },
  ],
  products: [
    { sku: "RICE-5KG", name: "Basmati Rice 5kg", category: "Grains", unit: "bag", reorderPoint: 20, reorderQty: 40, cost: 1650, sale: 1900, supplier: "Karachi Wholesale", opening: 18 },
    { sku: "OIL-5L", name: "Cooking Oil 5L", category: "Grocery", unit: "bottle", reorderPoint: 15, reorderQty: 30, cost: 2050, sale: 2350, supplier: "Karachi Wholesale", opening: 9 },
    { sku: "TEA-950G", name: "Tea 950g", category: "Beverages", unit: "pack", reorderPoint: 12, reorderQty: 24, cost: 1180, sale: 1400, supplier: "Lahore Foods Co", opening: 25 },
    { sku: "SUGAR-1KG", name: "Sugar 1kg", category: "Grocery", unit: "bag", reorderPoint: 40, reorderQty: 100, cost: 145, sale: 175, supplier: "Lahore Foods Co", opening: 32 },
    { sku: "SALT-800G", name: "Salt 800g", category: "Grocery", unit: "pack", reorderPoint: 25, reorderQty: 50, cost: 18, sale: 25, supplier: "Lahore Foods Co", opening: 60 },
    { sku: "DET-1KG", name: "Detergent 1kg", category: "Household", unit: "box", reorderPoint: 20, reorderQty: 40, cost: 620, sale: 740, supplier: "Islamabad Household", opening: 14 },
    { sku: "SOAP-100G", name: "Soap 100g", category: "Household", unit: "bar", reorderPoint: 50, reorderQty: 100, cost: 55, sale: 75, supplier: "Islamabad Household", opening: 88 },
    { sku: "FLOUR-10KG", name: "Flour 10kg", category: "Grains", unit: "bag", reorderPoint: 15, reorderQty: 30, cost: 950, sale: 1100, supplier: "Karachi Wholesale", opening: 22 },
    { sku: "LENTIL-1KG", name: "Lentils 1kg", category: "Grains", unit: "bag", reorderPoint: 30, reorderQty: 60, cost: 260, sale: 320, supplier: "Lahore Foods Co", opening: 12 },
    { sku: "MILK-1L", name: "Milk 1L", category: "Dairy", unit: "carton", reorderPoint: 60, reorderQty: 120, cost: 210, sale: 250, supplier: "Lahore Foods Co", opening: 44 },
  ],
};

const BRIGHT: CompanySeed = {
  ...ACME,
  orgId: "demo-bright",
  displayName: "Bright Wholesale (demo)",
  currency: "PKR",
  reorderRules: "Prepaid suppliers only. Order weekly on Monday. The owner approves every purchase order.",
  approverRoles: "owner only",
  // A smaller retailer: fewer products, different opening stock.
  products: ACME.products.slice(0, 6).map((product, index) => ({
    ...product,
    opening: index % 2 === 0 ? product.reorderPoint + 5 : Math.max(1, product.reorderPoint - 4),
  })),
};

async function nextId(client: Client, table: string, column: string): Promise<number> {
  const res = await client.query<{ id: number }>(
    `SELECT COALESCE(MAX(${column}), 0) + 1 AS id FROM inventory.${table} WHERE org_id = current_setting('app.tenant_id')`,
  );
  return res.rows[0].id;
}

async function seedCompany(client: Client, company: CompanySeed): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [company.orgId]);

    // Start clean for this company only (RLS scopes every delete).
    for (const table of [
      "import_rows",
      "imports",
      "audit_log",
      "purchase_order_items",
      "purchase_orders",
      "stock_movements",
      "products",
      "suppliers",
      "company_settings",
    ]) {
      await client.query(`DELETE FROM inventory.${table} WHERE org_id = current_setting('app.tenant_id')`);
    }

    const supplierIds = new Map<string, number>();
    for (const supplier of company.suppliers) {
      const id = await nextId(client, "suppliers", "supplier_id");
      await client.query(
        `INSERT INTO inventory.suppliers
           (org_id, supplier_id, supplier_name, email, phone, lead_time_days, payment_terms, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [company.orgId, id, supplier.name, supplier.email, supplier.phone, supplier.lead, supplier.terms, supplier.notes],
      );
      supplierIds.set(supplier.name, id);
    }

    const productIds = new Map<string, number>();
    for (const product of company.products) {
      const id = await nextId(client, "products", "product_id");
      await client.query(
        `INSERT INTO inventory.products
           (org_id, product_id, sku, product_name, category, unit, reorder_point,
            reorder_quantity, cost_price, sale_price, supplier_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          company.orgId,
          id,
          product.sku,
          product.name,
          product.category,
          product.unit,
          product.reorderPoint,
          product.reorderQty,
          product.cost,
          product.sale,
          supplierIds.get(product.supplier) ?? null,
        ],
      );
      productIds.set(product.sku, id);
      if (product.opening > 0) {
        await client.query(
          `INSERT INTO inventory.stock_movements
             (org_id, product_id, movement_type, quantity, reason, reference, created_by)
           VALUES ($1, $2, 'receive', $3, 'Opening stock (demo seed)', '', 'seed')`,
          [company.orgId, id, product.opening],
        );
      }
    }

    // A little history so the trend and valuation screens have something to show.
    for (const [index, product] of company.products.entries()) {
      const out = Math.max(1, Math.floor(product.opening / 6));
      await client.query(
        `INSERT INTO inventory.stock_movements
           (org_id, product_id, movement_type, quantity, reason, reference, created_by, created_at)
         VALUES ($1, $2, 'sale', $3, 'Counter sales (demo seed)', '', 'seed', now() - ($4 || ' days')::interval)`,
        [company.orgId, productIds.get(product.sku), -out, String(index + 1)],
      );
    }

    // One received order and one waiting for approval, so the PO screens and
    // the pipeline have real rows.
    const poYear = new Date().getUTCFullYear();
    const firstSupplier = company.suppliers[0];
    const firstSupplierId = supplierIds.get(firstSupplier.name) as number;
    const poLines = company.products.slice(0, 2);
    for (const [offset, status] of (["received", "pending_approval"] as const).entries()) {
      const poId = `PO-${poYear}-${String(offset + 1).padStart(4, "0")}`;
      await client.query(
        `INSERT INTO inventory.purchase_orders
           (org_id, po_id, supplier_id, status, order_date, expected_date, notes, created_by,
            approved_by, approved_at, received_at)
         VALUES ($1, $2, $3, $4, now()::date - $5::int, now()::date + 3, $6, 'seed',
                 $7, $8, $9)`,
        [
          company.orgId,
          poId,
          firstSupplierId,
          status,
          offset * 10,
          status === "received" ? "Demo delivery received." : "Waiting for a manager.",
          status === "received" ? "seed" : null,
          status === "received" ? new Date() : null,
          status === "received" ? new Date() : null,
        ],
      );
      for (const product of poLines) {
        await client.query(
          `INSERT INTO inventory.purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
           VALUES ($1, $2, $3, $4, $5)`,
          [company.orgId, poId, productIds.get(product.sku), product.reorderQty, product.cost],
        );
        if (status === "received") {
          await client.query(
            `INSERT INTO inventory.stock_movements
               (org_id, product_id, movement_type, quantity, reason, reference, created_by)
             VALUES ($1, $2, 'receive', $3, $4, $5, 'seed')`,
            [company.orgId, productIds.get(product.sku), product.reorderQty, `Delivery for ${poId}`, poId],
          );
        }
      }
    }

    await client.query(
      `INSERT INTO inventory.company_settings
         (org_id, currency, reorder_rules, approver_roles, low_stock_buffer_pct, default_lead_time_days)
       VALUES ($1, $2, $3, $4, 10, 7)`,
      [company.orgId, company.currency, company.reorderRules, company.approverRoles],
    );

    await client.query("COMMIT");
    console.log(
      `seeded ${company.displayName} (org ${company.orgId}): ` +
        `${company.suppliers.length} suppliers, ${company.products.length} products, 2 purchase orders`,
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function main(): Promise<void> {
  const dotenv = await import("dotenv");
  dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });
  const connectionString = (process.env as DataEnv).DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set. Put it in .dev.vars or your environment (never commit it).");
    process.exit(1);
  }

  const orgFlag = process.argv.indexOf("--org");
  const orgId = orgFlag >= 0 ? process.argv[orgFlag + 1] : undefined;
  if (orgFlag >= 0 && !orgId) {
    console.error("Usage: npm run seed:demo -- --org <your-org-id>");
    process.exit(1);
  }

  const companies = orgId ? [{ ...ACME, orgId, displayName: `Acme catalog for ${orgId}` }] : [ACME, BRIGHT];

  await withPgClient(connectionString, async (client) => {
    for (const company of companies) {
      await seedCompany(client, company);
    }
  });
}

main().catch((err) => {
  console.error("Seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
