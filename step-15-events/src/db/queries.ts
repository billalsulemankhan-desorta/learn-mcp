import { toVectorLiteral } from "../embeddings";
import { appendEvent, monthlyRevenue, salesThreshold } from "../events/outbox";
import { forTenant, type TenantContext } from "./tenant.js";

export interface DbConfig {
  databaseUrl: string;
  orgId: string;
}

function tenantCtx(db: DbConfig): TenantContext {
  return { connectionString: db.databaseUrl, orgId: db.orgId };
}

/**
 * An error caused by the caller's input (unknown product, duplicate line,
 * bad cursor). Tools turn it into a recoverable `isError` result instead of
 * an opaque server error.
 */
export class BusinessInputError extends Error {}

// --- describe_schema ---

export interface ColumnInfo {
  column_name: string;
  data_type: string;
  is_nullable: string;
  column_default: string | null;
}

export interface TableInfo {
  schema: string;
  name: string;
  columns: ColumnInfo[];
  primary_key: string[];
  foreign_keys: { column: string; references: string }[];
}

/**
 * Catalog metadata only: table and column names, keys and references.
 * No business row is read, and no SQL comes from the model.
 */
export async function describeSchema(db: DbConfig): Promise<TableInfo[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const tablesRes = await client.query<{ table_schema: string; table_name: string }>(
      `SELECT table_schema, table_name
       FROM information_schema.tables
       WHERE table_schema IN ('sales', 'staging')
         AND table_type = 'BASE TABLE'
       ORDER BY table_schema, table_name`,
    );

    const result: TableInfo[] = [];
    for (const t of tablesRes.rows) {
      const cols = await client.query<ColumnInfo>(
        `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2
         ORDER BY ordinal_position`,
        [t.table_schema, t.table_name],
      );

      const pk = await client.query<{ column_name: string }>(
        `SELECT kcu.column_name
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
         WHERE tc.constraint_type = 'PRIMARY KEY'
           AND tc.table_schema = $1 AND tc.table_name = $2
         ORDER BY kcu.ordinal_position`,
        [t.table_schema, t.table_name],
      );

      // Pair each referencing column with the column it points at by ordinal
      // position; joining constraint_column_usage alone would cross-multiply
      // the columns of a composite foreign key.
      const fks = await client.query<{ column_name: string; foreign_table: string; foreign_column: string }>(
        `SELECT kcu.column_name,
                ccu.table_schema || '.' || ccu.table_name AS foreign_table,
                ccu.column_name AS foreign_column
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
         JOIN information_schema.referential_constraints rc
           ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
         JOIN information_schema.key_column_usage ccu
           ON ccu.constraint_name = rc.unique_constraint_name
          AND ccu.constraint_schema = rc.unique_constraint_schema
          AND ccu.ordinal_position = kcu.position_in_unique_constraint
         WHERE tc.constraint_type = 'FOREIGN KEY'
           AND tc.table_schema = $1 AND tc.table_name = $2
         ORDER BY kcu.ordinal_position`,
        [t.table_schema, t.table_name],
      );

      result.push({
        schema: t.table_schema,
        name: t.table_name,
        columns: cols.rows,
        primary_key: pk.rows.map((r) => r.column_name),
        foreign_keys: fks.rows.map((r) => ({
          column: r.column_name,
          references: `${r.foreign_table}(${r.foreign_column})`,
        })),
      });
    }
    return result;
  });
}

// --- answer_business_question (fixed, parameterized queries) ---

export const BUSINESS_QUESTIONS = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "orders_by_city",
  "category_revenue",
  "sales_rep_performance",
  "payment_method_split",
  "average_order_value",
  "recent_orders",
  "price_changes_over_time",
] as const;

export type BusinessQuestion = (typeof BUSINESS_QUESTIONS)[number];

export interface DateRange {
  fromDate?: string;
  toDate?: string;
}

// Every business query takes $1 = org_id and $2/$3 = optional date range.
// The org filter stays in the SQL even though row-level security also hides
// other companies' rows: two independent guards, and the static test in
// test/query-tenant-filter.test.ts checks this filter is never dropped.
const DATE_FILTER_ORDERS = `AND ($2::date IS NULL OR o.order_date >= $2)
       AND ($3::date IS NULL OR o.order_date <= $3)`;

const MONTHLY_REVENUE_SQL = `
  SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
         SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue,
         COUNT(DISTINCT o.order_id) AS orders
  FROM sales.orders o
  JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  WHERE o.org_id = $1
    ${DATE_FILTER_ORDERS}
  GROUP BY 1
  ORDER BY 1
  LIMIT $4`;

const TOP_PRODUCTS_SQL = `
  SELECT p.product_name,
         c.category_name,
         SUM(oi.quantity)::bigint AS units_sold,
         SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
  FROM sales.order_items oi
  JOIN sales.orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
  JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
  JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
  WHERE oi.org_id = $1
    ${DATE_FILTER_ORDERS}
  GROUP BY p.product_name, c.category_name
  ORDER BY revenue DESC
  LIMIT $4`;

const BEST_CUSTOMERS_SQL = `
  SELECT cu.customer_name, cu.customer_city,
         COUNT(DISTINCT o.order_id) AS orders,
         SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS total_spend
  FROM sales.customers cu
  JOIN sales.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
  JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  WHERE cu.org_id = $1
    ${DATE_FILTER_ORDERS}
  GROUP BY cu.customer_name, cu.customer_city
  ORDER BY total_spend DESC
  LIMIT $4`;

const QUERIES: Record<BusinessQuestion, { label: string; sql: string; limit: number }> = {
  monthly_revenue: {
    label: "Monthly revenue (by order month)",
    sql: MONTHLY_REVENUE_SQL,
    limit: 24,
  },
  top_products: {
    label: "Top products by revenue",
    sql: TOP_PRODUCTS_SQL,
    limit: 10,
  },
  best_customers: {
    label: "Best customers by total spend",
    sql: BEST_CUSTOMERS_SQL,
    limit: 10,
  },
  orders_by_city: {
    label: "Orders and revenue by customer city",
    sql: `
      SELECT cu.customer_city,
             COUNT(DISTINCT o.order_id) AS orders,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.customers cu
      JOIN sales.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
        ${DATE_FILTER_ORDERS}
      GROUP BY cu.customer_city
      ORDER BY revenue DESC
      LIMIT $4`,
    limit: 50,
  },
  category_revenue: {
    label: "Revenue by product category",
    sql: `
      SELECT c.category_name,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.order_items oi
      JOIN sales.orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
      JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE oi.org_id = $1
        ${DATE_FILTER_ORDERS}
      GROUP BY c.category_name
      ORDER BY revenue DESC
      LIMIT $4`,
    limit: 50,
  },
  sales_rep_performance: {
    label: "Sales rep performance (revenue and orders handled)",
    sql: `
      SELECT o.sales_rep,
             COUNT(DISTINCT o.order_id) AS orders,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.orders o
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
        ${DATE_FILTER_ORDERS}
      GROUP BY o.sales_rep
      ORDER BY revenue DESC
      LIMIT $4`,
    limit: 50,
  },
  payment_method_split: {
    label: "Payment method split",
    sql: `
      SELECT o.payment_method,
             COUNT(DISTINCT o.order_id) AS orders,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.orders o
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
        ${DATE_FILTER_ORDERS}
      GROUP BY o.payment_method
      ORDER BY revenue DESC
      LIMIT $4`,
    limit: 50,
  },
  average_order_value: {
    label: "Average order value (overall)",
    sql: `
      SELECT COUNT(*)::bigint AS orders,
             AVG(order_total)::numeric(12,2) AS avg_order_value,
             MIN(order_total)::numeric(12,2) AS min_order_value,
             MAX(order_total)::numeric(12,2) AS max_order_value
      FROM (
        SELECT o.order_id, SUM(oi.quantity * oi.unit_price) AS order_total
        FROM sales.orders o
        JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
        WHERE o.org_id = $1
          ${DATE_FILTER_ORDERS}
        GROUP BY o.order_id
      ) t
      LIMIT $4`,
    limit: 1,
  },
  recent_orders: {
    label: "Most recent orders",
    sql: `
      SELECT o.order_id, o.order_date, cu.customer_name,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS order_total
      FROM sales.orders o
      JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
        ${DATE_FILTER_ORDERS}
      GROUP BY o.order_id, o.order_date, cu.customer_name
      ORDER BY o.order_date DESC, o.order_id DESC
      LIMIT $4`,
    limit: 10,
  },
  price_changes_over_time: {
    label: "Sale price over time for a product (shows copy-on-purpose unit_price)",
    sql: `
      SELECT p.product_name, o.order_date, oi.unit_price AS sale_price, p.catalog_price
      FROM sales.order_items oi
      JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN sales.orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
      WHERE oi.org_id = $1 AND p.product_name = 'Basmati Rice 5kg'
        ${DATE_FILTER_ORDERS}
      ORDER BY o.order_date
      LIMIT $4`,
    limit: 100,
  },
};

export async function answerBusinessQuestion(
  db: DbConfig,
  question: BusinessQuestion,
  range: DateRange = {},
): Promise<{ question: BusinessQuestion; label: string; rows: unknown[] }> {
  const entry = QUERIES[question];
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query(entry.sql, [
      db.orgId,
      range.fromDate ?? null,
      range.toDate ?? null,
      entry.limit,
    ]);
    return { question, label: entry.label, rows: res.rows };
  });
}

// --- get_sales_summary (reuses the fixed question SQL) ---

export const SUMMARY_GROUP_BYS = ["month", "product", "customer"] as const;
export type SummaryGroupBy = (typeof SUMMARY_GROUP_BYS)[number];

const SUMMARY_SQL: Record<SummaryGroupBy, { sql: string; revenueColumn: string }> = {
  month: { sql: MONTHLY_REVENUE_SQL, revenueColumn: "revenue" },
  product: { sql: TOP_PRODUCTS_SQL, revenueColumn: "revenue" },
  customer: { sql: BEST_CUSTOMERS_SQL, revenueColumn: "total_spend" },
};

export interface SalesSummary {
  groupBy: SummaryGroupBy;
  fromDate: string | null;
  toDate: string | null;
  rows: Record<string, unknown>[];
  rowCount: number;
  totalRevenue: string;
  note: string;
}

export async function getSalesSummary(
  db: DbConfig,
  options: { groupBy: SummaryGroupBy; fromDate?: string; toDate?: string; limit?: number },
): Promise<SalesSummary> {
  const entry = SUMMARY_SQL[options.groupBy];
  const limit = options.limit ?? (options.groupBy === "month" ? 24 : 10);

  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<Record<string, unknown>>(entry.sql, [
      db.orgId,
      options.fromDate ?? null,
      options.toDate ?? null,
      limit,
    ]);

    // Summing the per-group totals gives the same overall total, in cents-safe
    // string form, without a second query over another company's data.
    const total = res.rows.reduce((sum, row) => sum + Number(row[entry.revenueColumn] ?? 0), 0);

    return {
      groupBy: options.groupBy,
      fromDate: options.fromDate ?? null,
      toDate: options.toDate ?? null,
      rows: res.rows,
      rowCount: res.rows.length,
      totalRevenue: total.toFixed(2),
      note:
        `Totals by ${options.groupBy} for your company only. ` +
        `Revenue is the sum of quantity x sale price (order_items.unit_price).`,
    };
  });
}

// --- list_orders (filters, cursor pagination, small pages) ---

export const ORDERS_PAGE_SIZE = { default: 20, max: 50 } as const;

export interface ListOrdersOptions {
  orderId?: string;
  fromDate?: string;
  toDate?: string;
  customer?: string;
  product?: string;
  cursor?: string;
  limit?: number;
}

export interface OrderRow {
  order_id: string;
  order_date: string;
  customer_name: string;
  customer_city: string;
  payment_method: string;
  sales_rep: string;
  items: number;
  total: string;
}

export interface OrdersPage {
  orders: OrderRow[];
  nextCursor: string | null;
  summary: string;
}

function encodeCursor(orderDate: string, orderId: string): string {
  const json = JSON.stringify([orderDate, orderId]);
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(cursor: string): [string, string] {
  let value: unknown;
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/");
    value = JSON.parse(atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "=")));
  } catch {
    throw new BusinessInputError(
      "Invalid cursor. Call list_orders again without a cursor to start from the first page.",
    );
  }
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== "string" || typeof value[1] !== "string") {
    throw new BusinessInputError(
      "Invalid cursor. Call list_orders again without a cursor to start from the first page.",
    );
  }
  return [value[0], value[1]];
}

export async function listOrders(db: DbConfig, options: ListOrdersOptions = {}): Promise<OrdersPage> {
  const limit = Math.min(Math.max(options.limit ?? ORDERS_PAGE_SIZE.default, 1), ORDERS_PAGE_SIZE.max);
  const where = ["o.org_id = $1"];
  const params: unknown[] = [db.orgId];

  if (options.fromDate) {
    params.push(options.fromDate);
    where.push(`o.order_date >= $${params.length}::date`);
  }
  if (options.orderId) {
    params.push(options.orderId);
    where.push(`o.order_id = $${params.length}`);
  }
  if (options.toDate) {
    params.push(options.toDate);
    where.push(`o.order_date <= $${params.length}::date`);
  }
  if (options.customer) {
    params.push(`%${options.customer}%`);
    where.push(`cu.customer_name ILIKE $${params.length}`);
  }
  if (options.product) {
    params.push(`%${options.product}%`);
    where.push(
      `EXISTS (
        SELECT 1 FROM sales.order_items x
        JOIN sales.products xp ON xp.org_id = x.org_id AND xp.product_id = x.product_id
        WHERE x.org_id = o.org_id AND x.order_id = o.order_id AND xp.product_name ILIKE $${params.length}
      )`,
    );
  }
  if (options.cursor) {
    const [orderDate, orderId] = decodeCursor(options.cursor);
    params.push(orderDate);
    const dateParam = params.length;
    params.push(orderId);
    where.push(`(o.order_date, o.order_id) < ($${dateParam}::date, $${dateParam + 1})`);
  }
  params.push(limit + 1);

  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<OrderRow>(
      `SELECT o.order_id,
              o.order_date::text AS order_date,
              cu.customer_name,
              cu.customer_city,
              o.payment_method,
              o.sales_rep,
              COUNT(oi.product_id)::int AS items,
              SUM(oi.quantity * oi.unit_price)::numeric(12,2)::text AS total
       FROM sales.orders o
       JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
       JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
       WHERE ${where.join("\n         AND ")}
       GROUP BY o.order_id, o.order_date, cu.customer_name, cu.customer_city, o.payment_method, o.sales_rep
       ORDER BY o.order_date DESC, o.order_id DESC
       LIMIT $${params.length}`,
      params,
    );

    const hasMore = res.rows.length > limit;
    const orders = hasMore ? res.rows.slice(0, limit) : res.rows;
    const last = orders[orders.length - 1];
    const nextCursor = hasMore && last ? encodeCursor(last.order_date, last.order_id) : null;

    const filters = [
      options.fromDate ? `from ${options.fromDate}` : null,
      options.toDate ? `to ${options.toDate}` : null,
      options.customer ? `customer matching "${options.customer}"` : null,
      options.product ? `product matching "${options.product}"` : null,
    ].filter(Boolean);

    const summary =
      `Showing ${orders.length} order(s)` +
      (filters.length ? ` (${filters.join(", ")})` : "") +
      (nextCursor ? ". More pages available: pass nextCursor as cursor." : ". That is the last page.");

    return { orders, nextCursor, summary };
  });
}

// --- create_order (validated, transactional write) ---

export const PAYMENT_METHODS = ["Cash", "Bank Transfer"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface CreateOrderInput {
  orderDate: string;
  customerEmail: string;
  paymentMethod: PaymentMethod;
  salesRep: string;
  items: { productName: string; quantity: number }[];
}

export interface CreatedOrder {
  order_id: string;
  order_date: string;
  customer_name: string;
  payment_method: PaymentMethod;
  total: string;
  items: { product_name: string; quantity: number; unit_price: string; line_total: string }[];
}

/**
 * Inserts one order and its lines in a single transaction. The product's
 * current catalog price is copied into order_items.unit_price (the copy on
 * purpose from step 5), so a later price change never rewrites history.
 */
export async function createOrder(db: DbConfig, input: CreateOrderInput): Promise<CreatedOrder> {
  return forTenant(tenantCtx(db), async (client) => {
    const seen = new Set<string>();
    for (const item of input.items) {
      if (seen.has(item.productName)) {
        throw new BusinessInputError(
          `Product "${item.productName}" appears twice. Merge it into one line with the total quantity.`,
        );
      }
      seen.add(item.productName);
    }

    const customer = await client.query<{ customer_id: number; customer_name: string }>(
      `SELECT customer_id, customer_name
       FROM sales.customers
       WHERE org_id = $1 AND lower(customer_email) = lower($2)`,
      [db.orgId, input.customerEmail],
    );
    if (!customer.rows[0]) {
      throw new BusinessInputError(
        `No customer with email "${input.customerEmail}" in your company. Check the address and try again.`,
      );
    }

    const names = [...seen];
    const products = await client.query<{
      product_id: number;
      product_name: string;
      catalog_price: string;
    }>(
      `SELECT product_id, product_name, catalog_price
       FROM sales.products
       WHERE org_id = $1 AND product_name = ANY($2::text[])`,
      [db.orgId, names],
    );
    const byName = new Map(products.rows.map((row) => [row.product_name, row]));
    const missing = names.filter((name) => !byName.has(name));
    if (missing.length > 0) {
      throw new BusinessInputError(
        `Unknown product(s): ${missing.join(", ")}. Use describe_schema or answer_business_question to check the catalog.`,
      );
    }

    const orderId = `ORD-${new Date().getUTCFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await client.query(
      `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
       VALUES ($1, $2, $3::date, $4, $5, $6)`,
      [
        db.orgId,
        orderId,
        input.orderDate,
        customer.rows[0].customer_id,
        input.paymentMethod,
        input.salesRep,
      ],
    );

    const lines: CreatedOrder["items"] = [];
    for (const item of input.items) {
      const product = byName.get(item.productName);
      if (!product) continue; // already rejected above; keeps TypeScript happy
      await client.query(
        `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [db.orgId, orderId, product.product_id, item.quantity, product.catalog_price],
      );
      lines.push({
        product_name: product.product_name,
        quantity: item.quantity,
        unit_price: product.catalog_price,
        line_total: (Number(product.catalog_price) * item.quantity).toFixed(2),
      });
    }

    const total = lines.reduce((sum, line) => sum + Number(line.line_total), 0).toFixed(2);

    // The transactional outbox: these rows commit with the order or not at all,
    // so a rolled-back order can never announce itself and a committed one
    // cannot lose its event even if the queue is down afterwards.
    await appendEvent(client, db.orgId, "order.created", {
      orderId,
      total,
      customerName: customer.rows[0].customer_name,
    });

    // Threshold state is read in the same transaction, so it includes this order.
    const monthTotal = await monthlyRevenue(client, db.orgId, input.orderDate);
    const threshold = await salesThreshold(client, db.orgId);
    if (Number(threshold) > 0) {
      const before = Number(monthTotal) - Number(total);
      if (before < Number(threshold) && Number(monthTotal) >= Number(threshold)) {
        await appendEvent(client, db.orgId, "sales.threshold_reached", {
          month: input.orderDate.slice(0, 7),
          total: monthTotal,
          threshold,
        });
      }
    }

    return {
      order_id: orderId,
      order_date: input.orderDate,
      customer_name: customer.rows[0].customer_name,
      payment_method: input.paymentMethod,
      total,
      items: lines,
    };
  });
}

// --- company settings (stored in Neon under RLS) ---

export interface CompanySettings {
  org_id: string;
  currency: string;
  fiscal_year_start_month: number;
  sales_threshold: string;
  sales_target: string;
  product_terms: string;
  signoff_steps: string;
  updated_at: string;
}

export interface CompanySettingsPatch {
  currency?: string;
  fiscalYearStartMonth?: number;
  salesThreshold?: number;
  salesTarget?: number;
  productTerms?: string;
  signoffSteps?: string;
}

const SETTINGS_COLUMNS = `org_id, currency, fiscal_year_start_month, sales_threshold::text AS sales_threshold,
         sales_target::text AS sales_target, product_terms, signoff_steps, updated_at::text AS updated_at`;

const GET_COMPANY_SETTINGS_SQL = `
  SELECT ${SETTINGS_COLUMNS}
  FROM sales.company_settings
  WHERE org_id = $1`;

const CREATE_DEFAULT_SETTINGS_SQL = `
  INSERT INTO sales.company_settings (org_id)
  VALUES ($1)
  ON CONFLICT (org_id) DO UPDATE SET org_id = EXCLUDED.org_id
  WHERE sales.company_settings.org_id = $1
  RETURNING ${SETTINGS_COLUMNS}`;

const UPDATE_COMPANY_SETTINGS_SQL = `
  INSERT INTO sales.company_settings
    (org_id, currency, fiscal_year_start_month, sales_threshold, sales_target, product_terms, signoff_steps)
  VALUES ($1, COALESCE($2, 'PKR'), COALESCE($3, 7), COALESCE($4, 0), COALESCE($5, 0), COALESCE($6, ''), COALESCE($7, ''))
  ON CONFLICT (org_id) DO UPDATE SET
    currency = COALESCE($2, sales.company_settings.currency),
    fiscal_year_start_month = COALESCE($3, sales.company_settings.fiscal_year_start_month),
    sales_threshold = COALESCE($4, sales.company_settings.sales_threshold),
    sales_target = COALESCE($5, sales.company_settings.sales_target),
    product_terms = COALESCE($6, sales.company_settings.product_terms),
    signoff_steps = COALESCE($7, sales.company_settings.signoff_steps),
    updated_at = now()
  WHERE sales.company_settings.org_id = $1
  RETURNING ${SETTINGS_COLUMNS}`;

/** Reads the company's settings, creating the default row on first use. */
export async function getCompanySettings(db: DbConfig): Promise<CompanySettings> {
  return forTenant(tenantCtx(db), async (client) => {
    const existing = await client.query<CompanySettings>(GET_COMPANY_SETTINGS_SQL, [db.orgId]);
    if (existing.rows[0]) return existing.rows[0];
    const created = await client.query<CompanySettings>(CREATE_DEFAULT_SETTINGS_SQL, [db.orgId]);
    return created.rows[0];
  });
}

/** Updates only the fields the caller supplied. */
export async function updateCompanySettings(
  db: DbConfig,
  patch: CompanySettingsPatch,
): Promise<CompanySettings> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<CompanySettings>(UPDATE_COMPANY_SETTINGS_SQL, [
      db.orgId,
      patch.currency ?? null,
      patch.fiscalYearStartMonth ?? null,
      patch.salesThreshold ?? null,
      patch.salesTarget ?? null,
      patch.productTerms ?? null,
      patch.signoffSteps ?? null,
    ]);
    return res.rows[0];
  });
}

// --- compare_designs ---

export interface CompareResult {
  question: string;
  flat: { description: string; rowCount: number; rows: unknown[]; anomalies: string[] };
  normalized: { description: string; rowCount: number; rows: unknown[]; notes: string[] };
}

const COMPARE_QUERIES: Record<string, { label: string; flatSql: string; normalizedSql: string; anomalies: string[]; notes: string[] }> = {
  customer_city: {
    label: "What city is Karachi Foods in? (shows update anomaly)",
    flatSql: `
      SELECT customer_name, customer_email, customer_city, COUNT(*)::int AS rows_seen
      FROM staging.flat_sales
      WHERE org_id = $1 AND customer_name = 'Karachi Foods'
      GROUP BY customer_name, customer_email, customer_city
      ORDER BY rows_seen DESC`,
    normalizedSql: `
      SELECT customer_name, customer_email, customer_city
      FROM sales.customers
      WHERE org_id = $1 AND customer_name = 'Karachi Foods'`,
    anomalies: [
      "Update anomaly: Karachi Foods appears with TWO cities ('Karachi' and 'Saddar, Karachi') because the city was repeated on every row and one row drifted.",
      "To fix the city you must update many rows; miss one and the data contradicts itself.",
    ],
    notes: [
      "Normalized: the city lives once in sales.customers. One update fixes it everywhere.",
    ],
  },
  product_category: {
    label: "What category is Basmati Rice 5kg? (single source of truth)",
    flatSql: `
      SELECT product_name, product_category, COUNT(*)::int AS rows_seen
      FROM staging.flat_sales
      WHERE org_id = $1 AND product_name LIKE '%Basmati Rice 5kg%'
      GROUP BY product_name, product_category
      ORDER BY rows_seen DESC`,
    normalizedSql: `
      SELECT p.product_name, c.category_name
      FROM sales.products p
      JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE p.org_id = $1 AND p.product_name = 'Basmati Rice 5kg'`,
    anomalies: [
      "The category 'Grains' is repeated on every Basmati Rice row in the flat table (duplication).",
      "A typo in one row would make the same product appear in two categories.",
    ],
    notes: [
      "Normalized (3NF): category lives in sales.categories, referenced by products.category_id. Each fact stored once.",
    ],
  },
  monthly_revenue: {
    label: "Monthly revenue (flat vs normalized)",
    flatSql: `
      SELECT to_char(date_trunc('month', order_date), 'YYYY-MM') AS month,
             SUM(quantity * unit_price)::numeric(12,2) AS revenue
      FROM staging.flat_sales
      WHERE org_id = $1 AND product_name NOT LIKE '%,%'
      GROUP BY 1 ORDER BY 1`,
    normalizedSql: `
      SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.orders o
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY 1 ORDER BY 1`,
    anomalies: [
      "The flat query must EXCLUDE bundled multi-product rows ('Sugar 1kg, Salt 800g') to avoid miscounting, so it silently drops real sales.",
      "Bundled cells also hide which products were sold (1NF violation).",
    ],
    notes: [
      "Normalized: every line is atomic, so revenue includes all sales with no special-casing.",
    ],
  },
};

export const COMPARE_QUESTIONS = Object.keys(COMPARE_QUERIES) as Array<keyof typeof COMPARE_QUERIES>;

export async function compareDesigns(
  db: DbConfig,
  question: string,
): Promise<CompareResult> {
  const entry = COMPARE_QUERIES[question];
  if (!entry) {
    throw new Error(`Unknown compare question: ${question}`);
  }
  return forTenant(tenantCtx(db), async (client) => {
    const flat = await client.query(entry.flatSql, [db.orgId]);
    const norm = await client.query(entry.normalizedSql, [db.orgId]);
    return {
      question: entry.label,
      flat: {
        description: "Query against staging.flat_sales (the messy spreadsheet).",
        rowCount: flat.rowCount ?? flat.rows.length,
        rows: flat.rows,
        anomalies: entry.anomalies,
      },
      normalized: {
        description: "Query against the normalized sales.* tables (scoped to org_id).",
        rowCount: norm.rowCount ?? norm.rows.length,
        rows: norm.rows,
        notes: entry.notes,
      },
    };
  });
}

// --- semantic search (pgvector) ---

export interface PolicyPassage {
  document_id: string;
  title: string;
  line: number;
  content: string;
  similarity: number;
}

export interface ProductMatch {
  product_id: number;
  product_name: string;
  description: string;
  similarity: number;
}

const SEARCH_POLICY_SQL = `
  SELECT p.document_id, d.title, p.line, p.content,
         1 - (p.embedding <=> $2::vector) AS similarity
  FROM sales.policy_passages p
  JOIN sales.policy_documents d ON d.org_id = p.org_id AND d.document_id = p.document_id
  WHERE p.org_id = $1 AND p.embedding IS NOT NULL
  ORDER BY p.embedding <=> $2::vector
  LIMIT $3`;

const FIND_PRODUCTS_SQL = `
  SELECT product_id, product_name, description,
         1 - (description_embedding <=> $2::vector) AS similarity
  FROM sales.products
  WHERE org_id = $1 AND description_embedding IS NOT NULL
  ORDER BY description_embedding <=> $2::vector
  LIMIT $3`;

const REPLACE_POLICY_DELETE_SQL = `
  DELETE FROM sales.policy_passages WHERE org_id = $1 AND document_id = $2`;

const REPLACE_POLICY_DOCUMENT_SQL = `
  INSERT INTO sales.policy_documents (org_id, document_id, title, version, updated_at)
  VALUES ($1, $2, $3, $4, now())
  ON CONFLICT (org_id, document_id) DO UPDATE SET
    title = EXCLUDED.title, version = EXCLUDED.version, updated_at = now()
  WHERE sales.policy_documents.org_id = $1`;

const INSERT_POLICY_PASSAGE_SQL = `
  INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding)
  VALUES ($1, $2, $3, $4, $5::vector)`;

export async function searchPolicyPassages(
  db: DbConfig,
  questionEmbedding: number[],
  limit = 3,
): Promise<PolicyPassage[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<PolicyPassage>(SEARCH_POLICY_SQL, [
      db.orgId,
      toVectorLiteral(questionEmbedding),
      limit,
    ]);
    return res.rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
  });
}

export async function findProductMatches(
  db: DbConfig,
  queryEmbedding: number[],
  limit = 5,
): Promise<ProductMatch[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ProductMatch>(FIND_PRODUCTS_SQL, [
      db.orgId,
      toVectorLiteral(queryEmbedding),
      limit,
    ]);
    return res.rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
  });
}

export interface PolicyDocumentInput {
  documentId: string;
  title: string;
  passages: { content: string; embedding: number[] }[];
}

/** Replaces a document and all of its passages in one transaction. */
export async function replacePolicyDocument(
  db: DbConfig,
  input: PolicyDocumentInput,
): Promise<{ documentId: string; title: string; version: number; passages: number }> {
  return forTenant(tenantCtx(db), async (client) => {
    const existing = await client.query<{ version: number }>(
      "SELECT version FROM sales.policy_documents WHERE org_id = $1 AND document_id = $2",
      [db.orgId, input.documentId],
    );
    const version = (existing.rows[0]?.version ?? 0) + 1;

    await client.query(REPLACE_POLICY_DELETE_SQL, [db.orgId, input.documentId]);
    await client.query(REPLACE_POLICY_DOCUMENT_SQL, [
      db.orgId,
      input.documentId,
      input.title,
      version,
    ]);
    for (let index = 0; index < input.passages.length; index++) {
      const passage = input.passages[index];
      await client.query(INSERT_POLICY_PASSAGE_SQL, [
        db.orgId,
        input.documentId,
        index + 1,
        passage.content,
        toVectorLiteral(passage.embedding),
      ]);
    }

    return {
      documentId: input.documentId,
      title: input.title,
      version,
      passages: input.passages.length,
    };
  });
}

// --- query inventory for the static tenant-filter check ---

/**
 * Every SQL statement that reads or writes a company's business rows.
 * test/query-tenant-filter.test.ts asserts each one still filters by org_id:
 * row-level security would hide a missing filter at runtime, so only a check
 * of the queries themselves can catch that bug.
 */
export const TENANT_SCOPED_SQL: { name: string; sql: string; kind?: "read" | "write" }[] = [
  ...(Object.entries(QUERIES) as [BusinessQuestion, { sql: string }][]).map(([name, entry]) => ({
    name: `answer_business_question:${name}`,
    sql: entry.sql,
  })),
  ...(Object.entries(SUMMARY_SQL) as [SummaryGroupBy, { sql: string }][]).map(([name, entry]) => ({
    name: `get_sales_summary:${name}`,
    sql: entry.sql,
  })),
  ...(Object.entries(COMPARE_QUERIES) as [string, { flatSql: string; normalizedSql: string }][]).flatMap(
    ([name, entry]) => [
      { name: `compare_designs:${name}:flat`, sql: entry.flatSql },
      { name: `compare_designs:${name}:normalized`, sql: entry.normalizedSql },
    ],
  ),
  { name: "get_company_settings", sql: GET_COMPANY_SETTINGS_SQL },
  { name: "create_default_settings", sql: CREATE_DEFAULT_SETTINGS_SQL },
  { name: "update_company_settings", sql: UPDATE_COMPANY_SETTINGS_SQL },
];
