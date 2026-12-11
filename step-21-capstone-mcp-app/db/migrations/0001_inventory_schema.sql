-- 0001_inventory_schema.sql
-- Stockroom Inventory: the business schema, normalized to 3NF.
--
-- Every table carries org_id first, because one deployment serves many
-- companies. Each fact is stored once:
--   * a supplier's terms live in inventory.suppliers, not on every order line
--   * a product's price and reorder rule live in inventory.products
--   * stock on hand is NOT stored: it is the sum of the movements, so it can
--     never disagree with the history that produced it (a view, not a column)
--   * a purchase order's line keeps the unit cost copied at the time it was
--     placed, so a later supplier price change never rewrites an old order
--
-- Row-level security is enabled in 0002_row_level_security.sql, which runs
-- after the tables exist. A new table in a later migration must add its own
-- policy, or it would be the one unprotected table.

CREATE SCHEMA IF NOT EXISTS inventory;

-- --- suppliers -------------------------------------------------------------

CREATE TABLE inventory.suppliers (
  org_id        text NOT NULL,
  supplier_id   integer NOT NULL,
  supplier_name text NOT NULL,
  email         text NOT NULL DEFAULT '',
  phone         text NOT NULL DEFAULT '',
  lead_time_days integer NOT NULL DEFAULT 7 CHECK (lead_time_days BETWEEN 0 AND 120),
  payment_terms text NOT NULL DEFAULT 'Net 30',
  notes         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, supplier_id),
  UNIQUE (org_id, supplier_name),
  CHECK (supplier_name <> ''),
  CHECK (length(notes) <= 2000)
);

-- --- products --------------------------------------------------------------

CREATE TABLE inventory.products (
  org_id           text NOT NULL,
  product_id       integer NOT NULL,
  sku              text NOT NULL,
  product_name     text NOT NULL,
  category         text NOT NULL,
  unit             text NOT NULL DEFAULT 'unit',
  reorder_point    integer NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  reorder_quantity integer NOT NULL DEFAULT 0 CHECK (reorder_quantity >= 0),
  cost_price       numeric(10,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  sale_price       numeric(10,2) NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
  supplier_id      integer,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, sku),
  UNIQUE (org_id, product_name),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers (org_id, supplier_id),
  CHECK (sku <> ''),
  CHECK (product_name <> ''),
  CHECK (category <> '')
);

-- --- stock movements: the ledger -------------------------------------------

CREATE TABLE inventory.stock_movements (
  org_id        text NOT NULL,
  movement_id   bigint GENERATED ALWAYS AS IDENTITY,
  product_id    integer NOT NULL,
  movement_type text NOT NULL
                CHECK (movement_type IN ('receive', 'sale', 'return', 'adjustment', 'damage', 'count')),
  -- Signed on purpose: + adds stock, - removes it. The sign is checked below
  -- against the type, so a "sale" can never secretly add stock.
  quantity      integer NOT NULL CHECK (quantity <> 0),
  reason        text NOT NULL DEFAULT '',
  reference     text NOT NULL DEFAULT '',
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, movement_id),
  FOREIGN KEY (org_id, product_id) REFERENCES inventory.products (org_id, product_id),
  CHECK (length(reason) <= 500),
  CHECK (
    (movement_type IN ('receive', 'return') AND quantity > 0) OR
    (movement_type IN ('sale', 'damage') AND quantity < 0) OR
    (movement_type IN ('adjustment', 'count'))
  )
);

CREATE INDEX idx_movements_org_product ON inventory.stock_movements (org_id, product_id, created_at DESC);
CREATE INDEX idx_movements_org_created ON inventory.stock_movements (org_id, created_at DESC);

-- Stock on hand is derived, never stored twice. security_invoker makes the
-- view run with the caller's rights, so the row-level security on the two
-- base tables still applies to every read through it.
CREATE VIEW inventory.stock_on_hand
WITH (security_invoker = true)
AS
SELECT
  p.org_id,
  p.product_id,
  p.sku,
  p.product_name,
  p.category,
  p.unit,
  p.reorder_point,
  p.reorder_quantity,
  p.cost_price,
  p.sale_price,
  p.supplier_id,
  p.active,
  COALESCE(SUM(m.quantity), 0)::integer AS on_hand,
  (COALESCE(SUM(m.quantity), 0) <= p.reorder_point) AS needs_reorder
FROM inventory.products p
LEFT JOIN inventory.stock_movements m
  ON m.org_id = p.org_id AND m.product_id = p.product_id
GROUP BY p.org_id, p.product_id;

-- --- purchase orders -------------------------------------------------------

CREATE TABLE inventory.purchase_orders (
  org_id        text NOT NULL,
  po_id         text NOT NULL,
  supplier_id   integer NOT NULL,
  status        text NOT NULL DEFAULT 'pending_approval'
                CHECK (status IN ('pending_approval', 'approved', 'sent', 'received', 'cancelled')),
  order_date    date NOT NULL DEFAULT CURRENT_DATE,
  expected_date date,
  notes         text NOT NULL DEFAULT '',
  created_by    text NOT NULL,
  approved_by   text,
  approved_at   timestamptz,
  received_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, po_id),
  FOREIGN KEY (org_id, supplier_id) REFERENCES inventory.suppliers (org_id, supplier_id),
  CHECK (length(notes) <= 2000)
);

CREATE TABLE inventory.purchase_order_items (
  org_id     text NOT NULL,
  po_id      text NOT NULL,
  product_id integer NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  -- COPY ON PURPOSE: the cost agreed when the order was placed.
  unit_cost  numeric(10,2) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(12,2) GENERATED ALWAYS AS (quantity * unit_cost) STORED,
  PRIMARY KEY (org_id, po_id, product_id),
  FOREIGN KEY (org_id, po_id) REFERENCES inventory.purchase_orders (org_id, po_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES inventory.products (org_id, product_id)
);

CREATE INDEX idx_po_org_status ON inventory.purchase_orders (org_id, status, order_date DESC);
CREATE INDEX idx_po_items_org_product ON inventory.purchase_order_items (org_id, product_id);
