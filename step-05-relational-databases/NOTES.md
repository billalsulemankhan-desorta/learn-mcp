https://learn-mcp-step-05.bilal-mcp.workers.dev/mcp

# Step 05 Notes

## What I built
- Copied step 04 into `step-05-relational-databases/` and reconfigured it as `learn-mcp-step-05` (its own Worker name, its own D1 auth DB binding, no shared KV/NOTES).
- Replaced the KV notes tools with Neon Postgres sales data (read-only MCP tools) and kept D1 for auth only.
- Added a real migration runner (`npm run migrate`) that applies numbered SQL files in `db/migrations/` in order and records them in `schema_migrations`.
- Added a seed script (`npm run seed:company -- --org <id>`) that copies the demo company's normalized data into another company.

## How to run (exact commands)

1. Install deps
```bash
cd step-05-relational-databases
npm install
```

2. Create a Neon branch for this step (you do this by hand in Neon console or neonctl)
- Create a Neon project (or use an existing one).
- Create a branch named `step-05` from your main branch, then a dev branch off `step-05` for experiments.
- Copy the connection string (pooled is fine for the Worker; direct is fine for migrations). Do NOT commit it.

3. Configure secrets/env (never commit real values)
```bash
# local dev + migration scripts read .dev.vars
copy .dev.vars.example .dev.vars   # Windows
# then edit .dev.vars and set DATABASE_URL to your Neon branch connection string

# Cloudflare Worker secret (run inside step-05-relational-databases/)
npx wrangler secret put DATABASE_URL
# paste the same Neon connection string when prompted
```

4. Apply migrations to a fresh Neon branch
```bash
# uses DATABASE_URL from .dev.vars / environment
npm run migrate
```

5. (Optional) Seed the demo data into your own company/org id so your signed-in account sees it
```bash
npm run seed:company -- --org <your-org-id>
```

6. Typecheck and tests
```bash
npm run typecheck
# integration tests require a REAL Postgres (no mocks). Set TEST_DATABASE_URL or DATABASE_URL.
npm test
```

7. Run locally / deploy
```bash
npm run dev      # local worker; MCP at http://127.0.0.1:8787/mcp
npm run deploy   # deploys learn-mcp-step-05
```

## 1NF / 2NF / 3NF walkthrough (with anomalies)

### The flat spreadsheet (`staging.flat_sales`)
One row per order line, but it repeats customer and product facts on every row and even crams multiple products into one cell.
- **Update anomaly:** Karachi Foods appears as `Karachi` on most rows but as `Saddar, Karachi` on ORD-2025-035 (row 36). Updating the city means touching many rows; miss one and the data contradicts itself.
- **Insert anomaly:** you can't record a new product/category until it appears on an order line.
- **Delete anomaly:** deleting the only order that mentions a bundled product loses that product's info.
- **1NF violation:** rows 5, 14, 31 store multiple products in one cell (`"Sugar 1kg, Salt 800g"`, `"Detergent 1kg, Tea 950g"`, `"Cooking Oil 5L, Sugar 1kg"`).

### 1NF (`0002_1nf.sql` -> `sales.order_lines_1nf`)
**Rule:** each cell holds one value; no repeating groups.  
**Fix:** split the 3 bundled rows into atomic rows (one product per row) and add `org_id` so every row is owned by a company.  
**Still broken (2NF):** the natural key for a line is (org_id, order_id, product_name). Customer/order facts depend only on (org_id, order_id); product category/price depend only on product_name -> partial dependencies.

### 2NF (`0003_2nf.sql` -> `sales.customers_2nf`, `products_2nf`, `orders_2nf`, `order_items_2nf`)
**Rule:** every non-key column depends on the WHOLE key (no partial dependencies).  
**Fix:** split into customers, products, orders, order_items. Composite keys include `org_id` and foreign keys include `org_id` so no row can point at another company's row.  
**Still broken (3NF):** `product_category` depends on `product_name` (a non-key), not on the key -> transitive dependency.

### 3NF (`0004_3nf.sql` -> `sales.categories`, `customers`, `products`, `orders`, `order_items`)
**Rule:** no non-key column depends on another non-key column (no transitive dependencies).  
**Fix:** extract `categories` and reference it by `category_id` from `products`. Each fact lives in one place.  
**Copy on purpose:** `order_items.unit_price` is the price charged at sale time. It deliberately duplicates price because catalog prices change but historical sales totals must not. `line_total` is generated from quantity*unit_price.

## ER diagram (3NF)

```mermaid
erDiagram
    CATEGORIES ||--o{ PRODUCTS : categorizes
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--o{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : sold_as

    CATEGORIES {
        text org_id PK
        int category_id PK
        text category_name
    }
    CUSTOMERS {
        text org_id PK
        int customer_id PK
        text customer_name
        text customer_email
        text customer_city
    }
    PRODUCTS {
        text org_id PK
        int product_id PK
        text product_name
        int category_id FK
        numeric catalog_price
    }
    ORDERS {
        text org_id PK
        text order_id PK
        date order_date
        int customer_id FK
        text payment_method
        text sales_rep
    }
    ORDER_ITEMS {
        text org_id PK
        text order_id PK
        int product_id PK
        int quantity
        numeric unit_price "copy on purpose: sale price"
        numeric line_total
    }
```

## Tools (read-only, fixed SQL, org-scoped)
- `describe_schema` — tables/columns/keys for `staging` and `sales` (no SQL from model).
- `answer_business_question` — one of 10 named questions (monthly_revenue, top_products, best_customers, orders_by_city, category_revenue, sales_rep_performance, payment_method_split, average_order_value, recent_orders, price_changes_over_time).
- `compare_designs` — runs a question against `staging.flat_sales` vs normalized `sales.*` and reports anomalies.

## Prompts to try (Claude / ChatGPT)
- "Use describe_schema to explain the sales schema and how the tables relate."
- "Use answer_business_question with question \"monthly_revenue\"."
- "Use answer_business_question with question \"top_products\"."
- "Use answer_business_question with question \"best_customers\"."
- "Use compare_designs with question \"customer_city\" — why did the old spreadsheet give a customer two different cities?"

## Reflection
- What I learned: 
- What was hard and how I got past it: 
- What I will learn next on my own: 
