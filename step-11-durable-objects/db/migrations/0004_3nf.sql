-- 0004_3nf.sql
-- 3NF: remove transitive dependency (product_category depended on product_name, not the key).
-- We extract categories into their own table and reference by category_id.
-- The intentional copy remains: order_items.unit_price is the price at sale time and
-- must NOT change when products.catalog_price changes.

-- Safe to re-run: drop in reverse dependency order, then rebuild from 2NF.
DROP TABLE IF EXISTS sales.order_items;
DROP TABLE IF EXISTS sales.orders;
DROP TABLE IF EXISTS sales.products;
DROP TABLE IF EXISTS sales.customers;
DROP TABLE IF EXISTS sales.categories;

CREATE TABLE sales.categories (
  org_id       text NOT NULL,
  category_id  integer NOT NULL,
  category_name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, category_name)
);

CREATE TABLE sales.customers (
  org_id         text NOT NULL,
  customer_id    integer NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, customer_email),
  CHECK (customer_name <> ''),
  CHECK (customer_email <> '')
);

CREATE TABLE sales.products (
  org_id        text NOT NULL,
  product_id    integer NOT NULL,
  product_name  text NOT NULL,
  category_id   integer NOT NULL,
  catalog_price numeric(10,2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, product_name),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories (org_id, category_id)
);

CREATE TABLE sales.orders (
  org_id         text NOT NULL,
  order_id       text NOT NULL,
  order_date     date NOT NULL,
  customer_id    integer NOT NULL,
  payment_method text NOT NULL,
  sales_rep      text NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id),
  CHECK (payment_method IN ('Cash', 'Bank Transfer'))
);

CREATE TABLE sales.order_items (
  org_id     text NOT NULL,
  order_id   text NOT NULL,
  product_id integer NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  -- COPY ON PURPOSE: the price charged at sale time. Kept even though products
  -- has catalog_price, because catalog prices change but historical sales must not.
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products (org_id, product_id)
);

-- Populate 3NF tables from the 2NF tables.

INSERT INTO sales.categories (org_id, category_id, category_name)
SELECT org_id, row_number() OVER (PARTITION BY org_id ORDER BY product_category), product_category
FROM (SELECT DISTINCT org_id, product_category FROM sales.products_2nf) t;

INSERT INTO sales.customers (org_id, customer_id, customer_name, customer_email, customer_city)
SELECT org_id, customer_id, customer_name, customer_email, customer_city
FROM sales.customers_2nf;

INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price)
SELECT p.org_id, p.product_id, p.product_name, c.category_id, p.catalog_price
FROM sales.products_2nf p
JOIN sales.categories c ON c.org_id = p.org_id AND c.category_name = p.product_category;

INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
SELECT org_id, order_id, order_date, customer_id, payment_method, sales_rep
FROM sales.orders_2nf;

INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT org_id, order_id, product_id, quantity, unit_price
FROM sales.order_items_2nf;

-- Helpful indexes for the fixed business queries (all scoped by org_id).
CREATE INDEX IF NOT EXISTS idx_orders_org_date ON sales.orders (org_id, order_date);
CREATE INDEX IF NOT EXISTS idx_orders_org_customer ON sales.orders (org_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_order_items_org_product ON sales.order_items (org_id, product_id);
CREATE INDEX IF NOT EXISTS idx_products_org_category ON sales.products (org_id, category_id);
