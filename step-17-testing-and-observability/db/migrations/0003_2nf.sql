-- 0003_2nf.sql
-- 2NF: remove partial dependencies on a composite key.
-- In 1NF the natural key for a line is (org_id, order_id, product_name) (conceptually).
-- Customer/order facts depend only on (org_id, order_id); product facts depend only on
-- (org_id, product_name). We split them out. Category still depends on product_name
-- (a non-key -> non-key smell) so 3NF is not satisfied yet.

-- Safe to re-run: drop in reverse dependency order, then rebuild from 1NF.
DROP TABLE IF EXISTS sales.order_items_2nf;
DROP TABLE IF EXISTS sales.orders_2nf;
DROP TABLE IF EXISTS sales.products_2nf;
DROP TABLE IF EXISTS sales.customers_2nf;

CREATE TABLE sales.customers_2nf (
  org_id         text NOT NULL,
  customer_id    integer NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, customer_email)
);

CREATE TABLE sales.products_2nf (
  org_id           text NOT NULL,
  product_id       integer NOT NULL,
  product_name     text NOT NULL,
  product_category text NOT NULL, -- still depends on product_name, not the key -> 3NF issue
  catalog_price    numeric(10,2) NOT NULL,
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, product_name)
);

CREATE TABLE sales.orders_2nf (
  org_id         text NOT NULL,
  order_id       text NOT NULL,
  order_date     date NOT NULL,
  customer_id    integer NOT NULL,
  payment_method text NOT NULL,
  sales_rep      text NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers_2nf (org_id, customer_id)
);

CREATE TABLE sales.order_items_2nf (
  org_id     text NOT NULL,
  order_id   text NOT NULL,
  product_id integer NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0), -- intentional copy of sale price
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders_2nf (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products_2nf (org_id, product_id)
);

-- Seed customers (one row per email within org). Use the latest city seen (shows why staging drifted).
INSERT INTO sales.customers_2nf (org_id, customer_id, customer_name, customer_email, customer_city)
SELECT 'demo',
       row_number() OVER (ORDER BY customer_email),
       (array_agg(customer_name ORDER BY order_date DESC))[1],
       customer_email,
       (array_agg(customer_city ORDER BY order_date DESC))[1]
FROM (SELECT DISTINCT customer_email, customer_name, customer_city, order_date FROM sales.order_lines_1nf) t
GROUP BY customer_email;

-- Seed products (one row per product name). Keep latest catalog price; category rides along (still 2NF-only smell).
INSERT INTO sales.products_2nf (org_id, product_id, product_name, product_category, catalog_price)
SELECT 'demo',
       row_number() OVER (ORDER BY product_name),
       product_name,
       (array_agg(product_category ORDER BY order_date DESC))[1],
       (array_agg(unit_price ORDER BY order_date DESC))[1]
FROM (SELECT DISTINCT product_name, product_category, unit_price, order_date FROM sales.order_lines_1nf) t
GROUP BY product_name;

-- Seed orders (one row per order).
INSERT INTO sales.orders_2nf (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
SELECT DISTINCT ON (l.org_id, l.order_id)
  l.org_id, l.order_id, l.order_date, c.customer_id, l.payment_method, l.sales_rep
FROM sales.order_lines_1nf l
JOIN sales.customers_2nf c ON c.org_id = l.org_id AND c.customer_email = l.customer_email
ORDER BY l.org_id, l.order_id, l.order_date;

-- Seed order items (fact table). unit_price is the price AT SALE TIME (kept on purpose).
INSERT INTO sales.order_items_2nf (org_id, order_id, product_id, quantity, unit_price)
SELECT l.org_id, l.order_id, p.product_id, l.quantity, l.unit_price
FROM sales.order_lines_1nf l
JOIN sales.products_2nf p ON p.org_id = l.org_id AND p.product_name = l.product_name;
