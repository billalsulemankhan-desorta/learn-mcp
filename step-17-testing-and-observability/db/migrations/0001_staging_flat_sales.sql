-- 0001_staging_flat_sales.sql
-- A deliberately messy "spreadsheet" import: one row per order line, but with
-- repeated customer/product facts and a few cells that cram multiple products
-- together. This makes update, insert, and delete anomalies easy to demonstrate.

CREATE SCHEMA IF NOT EXISTS staging;

DROP TABLE IF EXISTS staging.flat_sales;

CREATE TABLE staging.flat_sales (
  row_id          integer PRIMARY KEY,
  order_id        text NOT NULL,
  order_date      date NOT NULL,
  customer_name   text NOT NULL,
  customer_email  text NOT NULL,
  customer_city   text NOT NULL,
  product_name    text NOT NULL, -- sometimes contains "A, B" (1NF violation)
  product_category text NOT NULL, -- sometimes contains "Cat A, Cat B"
  unit_price      numeric(10,2) NOT NULL, -- price for the (possibly bundled) cell
  quantity        integer NOT NULL,
  payment_method  text NOT NULL,
  sales_rep       text NOT NULL
);

-- 12 months of realistic distributor sales (Karachi/Lahore/Islamabad).
-- Customer details are repeated on every line (update anomaly).
-- Product details are repeated on every line (update anomaly).
-- Some rows bundle multiple products in one cell (1NF violation).
INSERT INTO staging.flat_sales
  (row_id, order_id, order_date, customer_name, customer_email, customer_city,
   product_name, product_category, unit_price, quantity, payment_method, sales_rep)
VALUES
  -- January
  (1,  'ORD-2025-001', '2025-01-03', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      1800.00, 10, 'Bank Transfer', 'Ayesha'),
  (2,  'ORD-2025-001', '2025-01-03', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Cooking Oil 5L',          'Grocery',     2200.00,  5, 'Bank Transfer', 'Ayesha'),
  (3,  'ORD-2025-002', '2025-01-08', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Basmati Rice 5kg',        'Grains',      1800.00, 20, 'Cash',          'Bilal'),
  (4,  'ORD-2025-003', '2025-01-15', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Tea 950g',                'Beverages',   1350.00, 12, 'Bank Transfer', 'Ayesha'),
  (5,  'ORD-2025-004', '2025-01-22', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Sugar 1kg, Salt 800g',    'Grocery, Grocery',  180.00, 30, 'Cash',     'Bilal'), -- 1NF violation (multi-product cell)

  -- February
  (6,  'ORD-2025-005', '2025-02-02', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Cooking Oil 5L',         'Grocery',     2200.00,  8, 'Bank Transfer', 'Sana'),
  (7,  'ORD-2025-006', '2025-02-10', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Tea 950g',                'Beverages',   1350.00, 15, 'Cash',          'Bilal'),
  (8,  'ORD-2025-007', '2025-02-14', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      1850.00, 12, 'Bank Transfer', 'Ayesha'), -- price change over time
  (9,  'ORD-2025-008', '2025-02-25', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Sugar 1kg',               'Grocery',      160.00, 50, 'Cash',          'Sana'),

  -- March
  (10, 'ORD-2025-009', '2025-03-01', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Basmati Rice 5kg',        'Grains',      1850.00, 10, 'Bank Transfer', 'Ayesha'),
  (11, 'ORD-2025-010', '2025-03-07', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Cooking Oil 5L',          'Grocery',     2300.00,  6, 'Bank Transfer', 'Ayesha'),
  (12, 'ORD-2025-011', '2025-03-12', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Detergent 1kg',           'Household',    650.00, 20, 'Cash',          'Bilal'),
  (13, 'ORD-2025-012', '2025-03-20', 'Rawalpindi Store',  'contact@rpstore.pk',      'Rawalpindi','Tea 950g',               'Beverages',   1400.00,  8, 'Bank Transfer', 'Sana'),
  (14, 'ORD-2025-013', '2025-03-28', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Detergent 1kg, Tea 950g', 'Household, Beverages', 1000.00, 5, 'Cash',   'Bilal'), -- 1NF violation

  -- April
  (15, 'ORD-2025-014', '2025-04-02', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Basmati Rice 5kg',       'Grains',      1850.00, 15, 'Bank Transfer', 'Sana'),
  (16, 'ORD-2025-015', '2025-04-09', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Cooking Oil 5L',          'Grocery',     2300.00, 10, 'Cash',          'Sana'),
  (17, 'ORD-2025-016', '2025-04-16', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Sugar 1kg',               'Grocery',      170.00, 40, 'Cash',          'Bilal'),
  (18, 'ORD-2025-017', '2025-04-23', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Detergent 1kg',           'Household',    680.00, 10, 'Bank Transfer', 'Ayesha'),

  -- May
  (19, 'ORD-2025-018', '2025-05-03', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      1900.00, 18, 'Bank Transfer', 'Ayesha'),
  (20, 'ORD-2025-019', '2025-05-11', 'Rawalpindi Store',  'contact@rpstore.pk',      'Rawalpindi','Cooking Oil 5L',         'Grocery',     2350.00,  7, 'Bank Transfer', 'Sana'),
  (21, 'ORD-2025-020', '2025-05-19', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Tea 950g',                'Beverages',   1450.00, 10, 'Cash',          'Bilal'),
  (22, 'ORD-2025-021', '2025-05-27', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Sugar 1kg',              'Grocery',      175.00, 60, 'Cash',          'Sana'),

  -- June
  (23, 'ORD-2025-022', '2025-06-04', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Tea 950g',                'Beverages',   1450.00, 20, 'Bank Transfer', 'Ayesha'),
  (24, 'ORD-2025-023', '2025-06-12', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Cooking Oil 5L',          'Grocery',     2350.00,  9, 'Bank Transfer', 'Ayesha'),
  (25, 'ORD-2025-024', '2025-06-18', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Basmati Rice 5kg',        'Grains',      1900.00, 25, 'Cash',          'Sana'),
  (26, 'ORD-2025-025', '2025-06-26', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Detergent 1kg',           'Household',    700.00, 15, 'Cash',          'Bilal'),

  -- July
  (27, 'ORD-2025-026', '2025-07-02', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      1950.00, 14, 'Bank Transfer', 'Ayesha'),
  (28, 'ORD-2025-027', '2025-07-09', 'Rawalpindi Store',  'contact@rpstore.pk',      'Rawalpindi','Sugar 1kg',              'Grocery',      180.00, 35, 'Cash',          'Sana'),
  (29, 'ORD-2025-028', '2025-07-16', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Tea 950g',               'Beverages',   1500.00, 12, 'Bank Transfer', 'Sana'),
  (30, 'ORD-2025-029', '2025-07-24', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Basmati Rice 5kg',        'Grains',      1950.00, 11, 'Bank Transfer', 'Ayesha'),
  (31, 'ORD-2025-030', '2025-07-30', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Cooking Oil 5L, Sugar 1kg','Grocery, Grocery', 1250.00, 10, 'Cash',     'Bilal'), -- 1NF violation

  -- August
  (32, 'ORD-2025-031', '2025-08-03', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Cooking Oil 5L',          'Grocery',     2400.00,  8, 'Bank Transfer', 'Ayesha'),
  (33, 'ORD-2025-032', '2025-08-11', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Detergent 1kg',           'Household',    720.00, 18, 'Cash',          'Sana'),
  (34, 'ORD-2025-033', '2025-08-19', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Basmati Rice 5kg',        'Grains',      1950.00, 16, 'Cash',          'Bilal'),
  (35, 'ORD-2025-034', '2025-08-27', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Tea 950g',                'Beverages',   1500.00, 14, 'Bank Transfer', 'Ayesha'),

  -- September
  (36, 'ORD-2025-035', '2025-09-02', 'Karachi Foods',     'buyer@karachifoods.pk',   'Saddar, Karachi', 'Basmati Rice 5kg','Grains',  2000.00, 20, 'Bank Transfer', 'Ayesha'), -- city drift (update anomaly)
  (37, 'ORD-2025-036', '2025-09-10', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Cooking Oil 5L',          'Grocery',     2450.00,  9, 'Bank Transfer', 'Sana'),
  (38, 'ORD-2025-037', '2025-09-18', 'Rawalpindi Store',  'contact@rpstore.pk',      'Rawalpindi','Detergent 1kg',          'Household',    740.00, 12, 'Cash',          'Sana'),
  (39, 'ORD-2025-038', '2025-09-25', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Sugar 1kg',               'Grocery',      185.00, 45, 'Cash',          'Bilal'),

  -- October
  (40, 'ORD-2025-039', '2025-10-04', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Tea 950g',                'Beverages',   1550.00, 18, 'Bank Transfer', 'Ayesha'),
  (41, 'ORD-2025-040', '2025-10-12', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Cooking Oil 5L',          'Grocery',     2450.00, 10, 'Bank Transfer', 'Ayesha'),
  (42, 'ORD-2025-041', '2025-10-20', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Basmati Rice 5kg',        'Grains',      2000.00, 22, 'Cash',          'Sana'),
  (43, 'ORD-2025-042', '2025-10-28', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Tea 950g',                'Beverages',   1550.00, 11, 'Cash',          'Bilal'),

  -- November
  (44, 'ORD-2025-043', '2025-11-03', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      2050.00, 16, 'Bank Transfer', 'Ayesha'),
  (45, 'ORD-2025-044', '2025-11-10', 'Faisalabad Traders','ft@faisalabad.pk',        'Faisalabad','Detergent 1kg',          'Household',    760.00, 14, 'Bank Transfer', 'Sana'),
  (46, 'ORD-2025-045', '2025-11-18', 'Rawalpindi Store',  'contact@rpstore.pk',      'Rawalpindi','Basmati Rice 5kg',       'Grains',      2050.00,  9, 'Bank Transfer', 'Sana'),
  (47, 'ORD-2025-046', '2025-11-26', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Sugar 1kg',               'Grocery',      190.00, 30, 'Cash',          'Ayesha'),

  -- December
  (48, 'ORD-2025-047', '2025-12-02', 'Lahore Mart',       'orders@lahoremart.pk',    'Lahore',   'Basmati Rice 5kg',        'Grains',      2100.00, 24, 'Cash',          'Bilal'),
  (49, 'ORD-2025-048', '2025-12-10', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Cooking Oil 5L',          'Grocery',     2500.00, 10, 'Bank Transfer', 'Ayesha'),
  (50, 'ORD-2025-049', '2025-12-18', 'Multan Wholesale',  'mw@multan.pk',            'Multan',   'Tea 950g',                'Beverages',   1600.00, 16, 'Cash',          'Sana'),
  (51, 'ORD-2025-050', '2025-12-24', 'Islamabad Grocers', 'info@isbgrocers.pk',      'Islamabad','Detergent 1kg',           'Household',    780.00, 12, 'Bank Transfer', 'Ayesha'),
  (52, 'ORD-2025-051', '2025-12-28', 'Karachi Foods',     'buyer@karachifoods.pk',   'Karachi',  'Basmati Rice 5kg',        'Grains',      2100.00, 15, 'Bank Transfer', 'Ayesha');
