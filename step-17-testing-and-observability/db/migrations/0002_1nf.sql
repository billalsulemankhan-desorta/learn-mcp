-- 0002_1nf.sql
-- 1NF: each cell holds one value; no repeating groups / multi-product cells.
-- We split the bundled rows (e.g. "Sugar 1kg, Salt 800g") into separate lines.
-- We also assign org_id ('demo') so every business row is owned by a company.

CREATE SCHEMA IF NOT EXISTS sales;

DROP TABLE IF EXISTS sales.order_lines_1nf;

CREATE TABLE sales.order_lines_1nf (
  org_id           text NOT NULL,
  line_id          integer NOT NULL,
  order_id         text NOT NULL,
  order_date       date NOT NULL,
  customer_name    text NOT NULL,
  customer_email   text NOT NULL,
  customer_city    text NOT NULL,
  product_name     text NOT NULL,
  product_category text NOT NULL,
  unit_price       numeric(10,2) NOT NULL,
  quantity         integer NOT NULL,
  payment_method   text NOT NULL,
  sales_rep        text NOT NULL,
  PRIMARY KEY (org_id, line_id)
);

-- Copy rows that are already atomic (single product).
INSERT INTO sales.order_lines_1nf
  (org_id, line_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, product_category, unit_price, quantity, payment_method, sales_rep)
SELECT
  'demo', row_id, order_id, order_date, customer_name, customer_email, customer_city,
  trim(product_name), trim(product_category), unit_price, quantity, payment_method, sales_rep
FROM staging.flat_sales
WHERE product_name NOT LIKE '%,%';

-- Split the 3 bundled rows into atomic rows (one product per row).
-- ORD-2025-004 (row 5): "Sugar 1kg, Salt 800g" / "Grocery, Grocery" qty 30, bundled price 180.00
INSERT INTO sales.order_lines_1nf VALUES
  ('demo', 5001, 'ORD-2025-004', '2025-01-22', 'Karachi Foods', 'buyer@karachifoods.pk', 'Karachi', 'Sugar 1kg', 'Grocery', 160.00, 30, 'Cash', 'Bilal'),
  ('demo', 5002, 'ORD-2025-004', '2025-01-22', 'Karachi Foods', 'buyer@karachifoods.pk', 'Karachi', 'Salt 800g', 'Grocery',  20.00, 30, 'Cash', 'Bilal');

-- ORD-2025-013 (row 14): "Detergent 1kg, Tea 950g" / "Household, Beverages" qty 5, bundled price 1000.00
INSERT INTO sales.order_lines_1nf VALUES
  ('demo', 14001, 'ORD-2025-013', '2025-03-28', 'Karachi Foods', 'buyer@karachifoods.pk', 'Karachi', 'Detergent 1kg', 'Household',  680.00, 5, 'Cash', 'Bilal'),
  ('demo', 14002, 'ORD-2025-013', '2025-03-28', 'Karachi Foods', 'buyer@karachifoods.pk', 'Karachi', 'Tea 950g',      'Beverages', 1400.00, 5, 'Cash', 'Bilal');

-- ORD-2025-030 (row 31): "Cooking Oil 5L, Sugar 1kg" / "Grocery, Grocery" qty 10, bundled price 1250.00
INSERT INTO sales.order_lines_1nf VALUES
  ('demo', 31001, 'ORD-2025-030', '2025-07-30', 'Lahore Mart', 'orders@lahoremart.pk', 'Lahore', 'Cooking Oil 5L', 'Grocery', 2350.00, 10, 'Cash', 'Bilal'),
  ('demo', 31002, 'ORD-2025-030', '2025-07-30', 'Lahore Mart', 'orders@lahoremart.pk', 'Lahore', 'Sugar 1kg',      'Grocery',  180.00, 10, 'Cash', 'Bilal');
