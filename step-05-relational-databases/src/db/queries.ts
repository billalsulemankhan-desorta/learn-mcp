import { withPgClient } from "./pg.js";

export interface DbConfig {
  databaseUrl: string;
  orgId: string;
}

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

export async function describeSchema(db: DbConfig): Promise<TableInfo[]> {
  return withPgClient(db.databaseUrl, async (client) => {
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

const QUERIES: Record<BusinessQuestion, { label: string; sql: string }> = {
  monthly_revenue: {
    label: "Monthly revenue (by order month)",
    sql: `
      SELECT to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue,
             COUNT(DISTINCT o.order_id) AS orders
      FROM sales.orders o
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY 1
      ORDER BY 1`,
  },
  top_products: {
    label: "Top products by revenue",
    sql: `
      SELECT p.product_name,
             c.category_name,
             SUM(oi.quantity)::bigint AS units_sold,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.order_items oi
      JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY p.product_name, c.category_name
      ORDER BY revenue DESC
      LIMIT 10`,
  },
  best_customers: {
    label: "Best customers by total spend",
    sql: `
      SELECT cu.customer_name, cu.customer_city,
             COUNT(DISTINCT o.order_id) AS orders,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS total_spend
      FROM sales.customers cu
      JOIN sales.orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
      GROUP BY cu.customer_name, cu.customer_city
      ORDER BY total_spend DESC
      LIMIT 10`,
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
      GROUP BY cu.customer_city
      ORDER BY revenue DESC`,
  },
  category_revenue: {
    label: "Revenue by product category",
    sql: `
      SELECT c.category_name,
             SUM(oi.quantity * oi.unit_price)::numeric(12,2) AS revenue
      FROM sales.order_items oi
      JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN sales.categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY c.category_name
      ORDER BY revenue DESC`,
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
      GROUP BY o.sales_rep
      ORDER BY revenue DESC`,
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
      GROUP BY o.payment_method
      ORDER BY revenue DESC`,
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
        GROUP BY o.order_id
      ) t`,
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
      GROUP BY o.order_id, o.order_date, cu.customer_name
      ORDER BY o.order_date DESC, o.order_id DESC
      LIMIT 10`,
  },
  price_changes_over_time: {
    label: "Sale price over time for a product (shows copy-on-purpose unit_price)",
    sql: `
      SELECT p.product_name, o.order_date, oi.unit_price AS sale_price, p.catalog_price
      FROM sales.order_items oi
      JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN sales.orders o ON o.org_id = oi.org_id AND o.order_id = oi.order_id
      WHERE oi.org_id = $1 AND p.product_name = 'Basmati Rice 5kg'
      ORDER BY o.order_date`,
  },
};

export async function answerBusinessQuestion(
  db: DbConfig,
  question: BusinessQuestion,
): Promise<{ question: BusinessQuestion; label: string; rows: unknown[] }> {
  const entry = QUERIES[question];
  return withPgClient(db.databaseUrl, async (client) => {
    const res = await client.query(entry.sql, [db.orgId]);
    return { question, label: entry.label, rows: res.rows };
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
      WHERE customer_name = 'Karachi Foods'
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
      WHERE product_name LIKE '%Basmati Rice 5kg%'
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
      WHERE product_name NOT LIKE '%,%'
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
  return withPgClient(db.databaseUrl, async (client) => {
    const flat = await client.query(entry.flatSql);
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
