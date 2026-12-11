import { forTenant, type TenantContext } from "./tenant.js";

export interface DbConfig {
  databaseUrl: string;
  orgId: string;
}

function tenantCtx(db: DbConfig): TenantContext {
  return { connectionString: db.databaseUrl, orgId: db.orgId };
}

/**
 * An error caused by the caller's input (unknown SKU, duplicate line, wrong
 * status). Tools turn it into a recoverable `isError` result instead of an
 * opaque server error.
 */
export class BusinessInputError extends Error {}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), max);
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export interface ProductRow {
  product_id: number;
  sku: string;
  product_name: string;
  category: string;
  unit: string;
  reorder_point: number;
  reorder_quantity: number;
  cost_price: string;
  sale_price: string;
  supplier_id: number | null;
  supplier_name: string | null;
  active: boolean;
  on_hand: number;
  needs_reorder: boolean;
}

const PRODUCT_COLUMNS = `
  s.product_id, s.sku, s.product_name, s.category, s.unit,
  s.reorder_point, s.reorder_quantity,
  s.cost_price::text AS cost_price, s.sale_price::text AS sale_price,
  s.supplier_id, sup.supplier_name, s.active,
  s.on_hand, s.needs_reorder`;

const LIST_PRODUCTS_SQL = `
  SELECT ${PRODUCT_COLUMNS}
  FROM inventory.stock_on_hand s
  LEFT JOIN inventory.suppliers sup
    ON sup.org_id = s.org_id AND sup.supplier_id = s.supplier_id
  WHERE s.org_id = $1
    AND ($2::text IS NULL OR s.product_name ILIKE '%' || $2 || '%' OR s.sku ILIKE '%' || $2 || '%')
    AND ($3::text IS NULL OR s.category = $3)
    AND ($4::integer IS NULL OR s.supplier_id = $4)
    AND ($5::boolean IS NOT TRUE OR s.needs_reorder)
    AND ($6::boolean IS NOT TRUE OR s.active)
  ORDER BY s.product_name
  LIMIT $7`;

export const PRODUCTS_PAGE_MAX = 100;

export async function listProducts(
  db: DbConfig,
  options: {
    search?: string;
    category?: string;
    supplierId?: number;
    lowStockOnly?: boolean;
    activeOnly?: boolean;
    limit?: number;
  } = {},
): Promise<ProductRow[]> {
  const limit = clamp(options.limit, 50, PRODUCTS_PAGE_MAX);
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ProductRow>(LIST_PRODUCTS_SQL, [
      db.orgId,
      options.search ?? null,
      options.category ?? null,
      options.supplierId ?? null,
      options.lowStockOnly ?? false,
      options.activeOnly ?? false,
      limit,
    ]);
    return res.rows;
  });
}

const GET_PRODUCT_SQL = `
  SELECT ${PRODUCT_COLUMNS}
  FROM inventory.stock_on_hand s
  LEFT JOIN inventory.suppliers sup
    ON sup.org_id = s.org_id AND sup.supplier_id = s.supplier_id
  WHERE s.org_id = $1 AND s.product_id = $2`;

const RECENT_MOVEMENTS_SQL = `
  SELECT movement_id::text AS movement_id, movement_type, quantity,
         reason, reference, created_by, created_at::text AS created_at
  FROM inventory.stock_movements
  WHERE org_id = $1 AND product_id = $2
  ORDER BY created_at DESC, movement_id DESC
  LIMIT $3`;

export interface MovementRow {
  movement_id: string;
  movement_type: string;
  quantity: number;
  reason: string;
  reference: string;
  created_by: string;
  created_at: string;
}

export async function getProduct(
  db: DbConfig,
  productId: number,
  movementLimit = 10,
): Promise<{ product: ProductRow; movements: MovementRow[] } | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const product = await client.query<ProductRow>(GET_PRODUCT_SQL, [db.orgId, productId]);
    if (!product.rows[0]) return null;
    const movements = await client.query<MovementRow>(RECENT_MOVEMENTS_SQL, [
      db.orgId,
      productId,
      clamp(movementLimit, 10, 50),
    ]);
    return { product: product.rows[0], movements: movements.rows };
  });
}

const FIND_PRODUCT_BY_SKU_SQL = `
  SELECT ${PRODUCT_COLUMNS}
  FROM inventory.stock_on_hand s
  LEFT JOIN inventory.suppliers sup
    ON sup.org_id = s.org_id AND sup.supplier_id = s.supplier_id
  WHERE s.org_id = $1 AND lower(s.sku) = lower($2)`;

/** Exact SKU lookup, used by imports and by every write that names a SKU. */
export async function findProductBySku(
  db: DbConfig,
  sku: string,
): Promise<ProductRow | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ProductRow>(FIND_PRODUCT_BY_SKU_SQL, [db.orgId, sku.trim()]);
    return res.rows[0] ?? null;
  });
}

export interface CreateProductInput {
  sku: string;
  productName: string;
  category: string;
  unit?: string;
  reorderPoint?: number;
  reorderQuantity?: number;
  costPrice?: number;
  salePrice?: number;
  supplierId?: number;
  openingStock?: number;
  userId: string;
}

const INSERT_PRODUCT_SQL = `
  INSERT INTO inventory.products
    (org_id, product_id, sku, product_name, category, unit, reorder_point,
     reorder_quantity, cost_price, sale_price, supplier_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`;

const INSERT_MOVEMENT_SQL = `
  INSERT INTO inventory.stock_movements
    (org_id, product_id, movement_type, quantity, reason, reference, created_by)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`;

/**
 * Creates one product and, when opening stock is given, its first movement.
 * Both happen in one transaction: a product never appears with stock that has
 * no ledger row behind it.
 */
export async function createProduct(
  db: DbConfig,
  input: CreateProductInput,
): Promise<ProductRow> {
  return forTenant(tenantCtx(db), async (client) => {
    if (input.supplierId !== undefined) {
      const supplier = await client.query(
        `SELECT 1 FROM inventory.suppliers WHERE org_id = $1 AND supplier_id = $2`,
        [db.orgId, input.supplierId],
      );
      if (!supplier.rows[0]) {
        throw new BusinessInputError(
          `No supplier with id ${input.supplierId} in your company. Use list_suppliers to see the real ones.`,
        );
      }
    }

    const next = await client.query<{ id: number }>(
      `SELECT COALESCE(MAX(product_id), 0) + 1 AS id FROM inventory.products WHERE org_id = $1`,
      [db.orgId],
    );
    const productId = next.rows[0].id;
    try {
      await client.query(INSERT_PRODUCT_SQL, [
        db.orgId,
        productId,
        input.sku.trim(),
        input.productName.trim(),
        input.category.trim(),
        input.unit?.trim() || "unit",
        input.reorderPoint ?? 0,
        input.reorderQuantity ?? 0,
        input.costPrice ?? 0,
        input.salePrice ?? 0,
        input.supplierId ?? null,
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BusinessInputError(
          `A product with SKU "${input.sku}" or name "${input.productName}" already exists in your company. Use update_product instead.`,
        );
      }
      throw err;
    }

    if (input.openingStock && input.openingStock > 0) {
      await client.query(INSERT_MOVEMENT_SQL, [
        db.orgId,
        productId,
        "receive",
        input.openingStock,
        "Opening stock",
        "",
        input.userId,
      ]);
    }

    const created = await client.query<ProductRow>(GET_PRODUCT_SQL, [db.orgId, productId]);
    return created.rows[0];
  });
}

export interface UpdateProductInput {
  productId: number;
  productName?: string;
  category?: string;
  unit?: string;
  reorderPoint?: number;
  reorderQuantity?: number;
  costPrice?: number;
  salePrice?: number;
  supplierId?: number | null;
  active?: boolean;
}

const UPDATE_PRODUCT_SQL = `
  UPDATE inventory.products SET
    product_name = COALESCE($3, product_name),
    category = COALESCE($4, category),
    unit = COALESCE($5, unit),
    reorder_point = COALESCE($6, reorder_point),
    reorder_quantity = COALESCE($7, reorder_quantity),
    cost_price = COALESCE($8, cost_price),
    sale_price = COALESCE($9, sale_price),
    supplier_id = CASE WHEN $10::boolean THEN $11 ELSE supplier_id END,
    active = COALESCE($12, active)
  WHERE org_id = $1 AND product_id = $2
  RETURNING product_id`;

export async function updateProduct(
  db: DbConfig,
  input: UpdateProductInput,
): Promise<ProductRow> {
  return forTenant(tenantCtx(db), async (client) => {
    if (typeof input.supplierId === "number") {
      const supplier = await client.query(
        `SELECT 1 FROM inventory.suppliers WHERE org_id = $1 AND supplier_id = $2`,
        [db.orgId, input.supplierId],
      );
      if (!supplier.rows[0]) {
        throw new BusinessInputError(
          `No supplier with id ${input.supplierId} in your company. Use list_suppliers to see the real ones.`,
        );
      }
    }
    const setSupplier = input.supplierId !== undefined;
    const res = await client.query(UPDATE_PRODUCT_SQL, [
      db.orgId,
      input.productId,
      input.productName?.trim() ?? null,
      input.category?.trim() ?? null,
      input.unit?.trim() ?? null,
      input.reorderPoint ?? null,
      input.reorderQuantity ?? null,
      input.costPrice ?? null,
      input.salePrice ?? null,
      setSupplier,
      input.supplierId ?? null,
      input.active ?? null,
    ]);
    if (!res.rows[0]) {
      throw new BusinessInputError(
        `No product with id ${input.productId} in your company. Use list_products to find it.`,
      );
    }
    const updated = await client.query<ProductRow>(GET_PRODUCT_SQL, [db.orgId, input.productId]);
    return updated.rows[0];
  });
}

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------

export interface SupplierRow {
  supplier_id: number;
  supplier_name: string;
  email: string;
  phone: string;
  lead_time_days: number;
  payment_terms: string;
  notes: string;
  product_count: number;
  open_po_count: number;
}

const SUPPLIER_COLUMNS = `
  s.supplier_id, s.supplier_name, s.email, s.phone, s.lead_time_days,
  s.payment_terms, s.notes,
  (SELECT count(*)::int FROM inventory.products p
    WHERE p.org_id = s.org_id AND p.supplier_id = s.supplier_id) AS product_count,
  (SELECT count(*)::int FROM inventory.purchase_orders po
    WHERE po.org_id = s.org_id AND po.supplier_id = s.supplier_id
      AND po.status IN ('pending_approval', 'approved', 'sent')) AS open_po_count`;

const LIST_SUPPLIERS_SQL = `
  SELECT ${SUPPLIER_COLUMNS}
  FROM inventory.suppliers s
  WHERE s.org_id = $1
    AND ($2::text IS NULL OR s.supplier_name ILIKE '%' || $2 || '%')
  ORDER BY s.supplier_name
  LIMIT $3`;

export async function listSuppliers(
  db: DbConfig,
  options: { search?: string; limit?: number } = {},
): Promise<SupplierRow[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<SupplierRow>(LIST_SUPPLIERS_SQL, [
      db.orgId,
      options.search ?? null,
      clamp(options.limit, 50, 100),
    ]);
    return res.rows;
  });
}

const GET_SUPPLIER_SQL = `
  SELECT ${SUPPLIER_COLUMNS}
  FROM inventory.suppliers s
  WHERE s.org_id = $1 AND s.supplier_id = $2`;

export async function getSupplier(db: DbConfig, supplierId: number): Promise<SupplierRow | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<SupplierRow>(GET_SUPPLIER_SQL, [db.orgId, supplierId]);
    return res.rows[0] ?? null;
  });
}

export interface CreateSupplierInput {
  supplierName: string;
  email?: string;
  phone?: string;
  leadTimeDays?: number;
  paymentTerms?: string;
  notes?: string;
}

const INSERT_SUPPLIER_SQL = `
  INSERT INTO inventory.suppliers
    (org_id, supplier_id, supplier_name, email, phone, lead_time_days, payment_terms, notes)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;

export async function createSupplier(
  db: DbConfig,
  input: CreateSupplierInput,
): Promise<SupplierRow> {
  return forTenant(tenantCtx(db), async (client) => {
    const next = await client.query<{ id: number }>(
      `SELECT COALESCE(MAX(supplier_id), 0) + 1 AS id FROM inventory.suppliers WHERE org_id = $1`,
      [db.orgId],
    );
    const supplierId = next.rows[0].id;
    try {
      await client.query(INSERT_SUPPLIER_SQL, [
        db.orgId,
        supplierId,
        input.supplierName.trim(),
        input.email?.trim() ?? "",
        input.phone?.trim() ?? "",
        input.leadTimeDays ?? 7,
        input.paymentTerms?.trim() || "Net 30",
        input.notes?.trim() ?? "",
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BusinessInputError(
          `A supplier named "${input.supplierName}" already exists in your company.`,
        );
      }
      throw err;
    }
    const row = await client.query<SupplierRow>(GET_SUPPLIER_SQL, [db.orgId, supplierId]);
    return row.rows[0];
  });
}

export interface UpdateSupplierInput {
  supplierId: number;
  supplierName?: string;
  email?: string;
  phone?: string;
  leadTimeDays?: number;
  paymentTerms?: string;
  notes?: string;
}

const UPDATE_SUPPLIER_SQL = `
  UPDATE inventory.suppliers SET
    supplier_name = COALESCE($3, supplier_name),
    email = COALESCE($4, email),
    phone = COALESCE($5, phone),
    lead_time_days = COALESCE($6, lead_time_days),
    payment_terms = COALESCE($7, payment_terms),
    notes = COALESCE($8, notes)
  WHERE org_id = $1 AND supplier_id = $2
  RETURNING supplier_id`;

export async function updateSupplier(
  db: DbConfig,
  input: UpdateSupplierInput,
): Promise<SupplierRow> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query(UPDATE_SUPPLIER_SQL, [
      db.orgId,
      input.supplierId,
      input.supplierName?.trim() ?? null,
      input.email?.trim() ?? null,
      input.phone?.trim() ?? null,
      input.leadTimeDays ?? null,
      input.paymentTerms?.trim() ?? null,
      input.notes?.trim() ?? null,
    ]);
    if (!res.rows[0]) {
      throw new BusinessInputError(
        `No supplier with id ${input.supplierId} in your company. Use list_suppliers to find it.`,
      );
    }
    const row = await client.query<SupplierRow>(GET_SUPPLIER_SQL, [db.orgId, input.supplierId]);
    return row.rows[0];
  });
}

// ---------------------------------------------------------------------------
// Stock levels and movements
// ---------------------------------------------------------------------------

const STOCK_LEVEL_COLUMNS = `
  s.product_id, s.sku, s.product_name, s.category, s.unit,
  s.reorder_point, s.reorder_quantity, s.on_hand, s.needs_reorder,
  s.cost_price::text AS cost_price, s.supplier_id, sup.supplier_name`;

const LIST_STOCK_SQL = `
  SELECT ${STOCK_LEVEL_COLUMNS}
  FROM inventory.stock_on_hand s
  LEFT JOIN inventory.suppliers sup
    ON sup.org_id = s.org_id AND sup.supplier_id = s.supplier_id
  WHERE s.org_id = $1 AND s.active
    AND ($2::boolean IS NOT TRUE OR s.needs_reorder)
    AND ($3::text IS NULL OR s.product_name ILIKE '%' || $3 || '%' OR s.sku ILIKE '%' || $3 || '%')
    AND ($4::integer IS NULL OR s.supplier_id = $4)
  ORDER BY s.needs_reorder DESC, s.product_name
  LIMIT $5`;

export interface StockLevelRow {
  product_id: number;
  sku: string;
  product_name: string;
  category: string;
  unit: string;
  reorder_point: number;
  reorder_quantity: number;
  on_hand: number;
  needs_reorder: boolean;
  cost_price: string;
  supplier_id: number | null;
  supplier_name: string | null;
}

export async function listStockLevels(
  db: DbConfig,
  options: { lowOnly?: boolean; search?: string; supplierId?: number; limit?: number } = {},
): Promise<StockLevelRow[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<StockLevelRow>(LIST_STOCK_SQL, [
      db.orgId,
      options.lowOnly ?? false,
      options.search ?? null,
      options.supplierId ?? null,
      clamp(options.limit, 50, PRODUCTS_PAGE_MAX),
    ]);
    return res.rows;
  });
}

const STOCK_TOTALS_SQL = `
  SELECT
    count(*)::int AS products,
    count(*) FILTER (WHERE needs_reorder)::int AS low_stock,
    count(*) FILTER (WHERE on_hand <= 0)::int AS out_of_stock,
    COALESCE(SUM(on_hand * cost_price), 0)::numeric(14,2)::text AS stock_value_cost,
    COALESCE(SUM(on_hand * sale_price), 0)::numeric(14,2)::text AS stock_value_sale
  FROM inventory.stock_on_hand
  WHERE org_id = $1 AND active`;

export interface StockTotals {
  products: number;
  low_stock: number;
  out_of_stock: number;
  stock_value_cost: string;
  stock_value_sale: string;
}

export async function getStockTotals(db: DbConfig): Promise<StockTotals> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<StockTotals>(STOCK_TOTALS_SQL, [db.orgId]);
    return res.rows[0];
  });
}

export const MOVEMENT_TYPES = ["receive", "sale", "return", "adjustment", "damage", "count"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export interface RecordMovementInput {
  productId: number;
  movementType: MovementType;
  quantity: number;
  reason?: string;
  reference?: string;
  userId: string;
}

export interface RecordedMovement {
  movement_id: string;
  product_id: number;
  sku: string;
  product_name: string;
  movement_type: MovementType;
  quantity: number;
  on_hand_before: number;
  on_hand_after: number;
}

/**
 * Appends one row to the ledger. Quantity is signed by the caller's intent:
 * receive/return are positive, sale/damage negative, adjustment/count either.
 * It refuses a movement that would take stock below zero, with the current
 * level in the message so the model can correct itself.
 */
export async function recordStockMovement(
  db: DbConfig,
  input: RecordMovementInput,
): Promise<RecordedMovement> {
  return forTenant(tenantCtx(db), async (client) => {
    const product = await client.query<{ product_id: number; sku: string; product_name: string; on_hand: number }>(
      `SELECT product_id, sku, product_name, on_hand
       FROM inventory.stock_on_hand WHERE org_id = $1 AND product_id = $2`,
      [db.orgId, input.productId],
    );
    const row = product.rows[0];
    if (!row) {
      throw new BusinessInputError(
        `No product with id ${input.productId} in your company. Use list_products to find it.`,
      );
    }

    const quantity = Math.trunc(input.quantity);
    if (quantity === 0) throw new BusinessInputError("Quantity must not be zero.");
    if ((input.movementType === "receive" || input.movementType === "return") && quantity < 0) {
      throw new BusinessInputError(
        `A "${input.movementType}" adds stock, so its quantity must be positive (got ${quantity}). Use "sale" or "damage" to remove stock.`,
      );
    }
    if ((input.movementType === "sale" || input.movementType === "damage") && quantity > 0) {
      throw new BusinessInputError(
        `A "${input.movementType}" removes stock, so its quantity must be negative (got ${quantity}). Use "receive" to add stock.`,
      );
    }
    const after = row.on_hand + quantity;
    if (after < 0) {
      throw new BusinessInputError(
        `That would leave "${row.sku}" at ${after}, below zero (it has ${row.on_hand} on hand). ` +
          "Record a smaller quantity, or fix the stock count first.",
      );
    }

    const inserted = await client.query<{ movement_id: string }>(
      `INSERT INTO inventory.stock_movements
         (org_id, product_id, movement_type, quantity, reason, reference, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING movement_id::text AS movement_id`,
      [
        db.orgId,
        row.product_id,
        input.movementType,
        quantity,
        input.reason?.trim() ?? "",
        input.reference?.trim() ?? "",
        input.userId,
      ],
    );

    return {
      movement_id: inserted.rows[0].movement_id,
      product_id: row.product_id,
      sku: row.sku,
      product_name: row.product_name,
      movement_type: input.movementType,
      quantity,
      on_hand_before: row.on_hand,
      on_hand_after: after,
    };
  });
}

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

export const PO_STATUSES = ["pending_approval", "approved", "sent", "received", "cancelled"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export interface PoSummaryRow {
  po_id: string;
  supplier_id: number;
  supplier_name: string;
  status: PoStatus;
  order_date: string;
  expected_date: string | null;
  line_count: number;
  total: string;
}

const PO_SUMMARY_COLUMNS = `
  po.po_id, po.supplier_id, sup.supplier_name, po.status,
  po.order_date::text AS order_date, po.expected_date::text AS expected_date,
  (SELECT count(*)::int FROM inventory.purchase_order_items i
    WHERE i.org_id = po.org_id AND i.po_id = po.po_id) AS line_count,
  (SELECT COALESCE(SUM(i.quantity * i.unit_cost), 0)::numeric(12,2)::text
    FROM inventory.purchase_order_items i
    WHERE i.org_id = po.org_id AND i.po_id = po.po_id) AS total`;

const LIST_POS_SQL = `
  SELECT ${PO_SUMMARY_COLUMNS}
  FROM inventory.purchase_orders po
  JOIN inventory.suppliers sup ON sup.org_id = po.org_id AND sup.supplier_id = po.supplier_id
  WHERE po.org_id = $1
    AND ($2::text IS NULL OR po.status = $2)
    AND ($3::integer IS NULL OR po.supplier_id = $3)
  ORDER BY po.order_date DESC, po.po_id DESC
  LIMIT $4`;

export async function listPurchaseOrders(
  db: DbConfig,
  options: { status?: PoStatus; supplierId?: number; limit?: number } = {},
): Promise<PoSummaryRow[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<PoSummaryRow>(LIST_POS_SQL, [
      db.orgId,
      options.status ?? null,
      options.supplierId ?? null,
      clamp(options.limit, 20, 50),
    ]);
    return res.rows;
  });
}

const GET_PO_SQL = `
  SELECT ${PO_SUMMARY_COLUMNS}, po.notes, po.created_by, po.approved_by,
         po.created_at::text AS created_at, po.updated_at::text AS updated_at
  FROM inventory.purchase_orders po
  JOIN inventory.suppliers sup ON sup.org_id = po.org_id AND sup.supplier_id = po.supplier_id
  WHERE po.org_id = $1 AND po.po_id = $2`;

const GET_PO_ITEMS_SQL = `
  SELECT i.product_id, p.sku, p.product_name, i.quantity,
         i.unit_cost::text AS unit_cost, i.line_total::text AS line_total
  FROM inventory.purchase_order_items i
  JOIN inventory.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
  WHERE i.org_id = $1 AND i.po_id = $2
  ORDER BY p.product_name`;

export interface PoItemRow {
  product_id: number;
  sku: string;
  product_name: string;
  quantity: number;
  unit_cost: string;
  line_total: string;
}

export interface PoDetail {
  po_id: string;
  supplier_id: number;
  supplier_name: string;
  status: PoStatus;
  order_date: string;
  expected_date: string | null;
  notes: string;
  created_by: string;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
  line_count: number;
  total: string;
  items: PoItemRow[];
}

export async function getPurchaseOrder(db: DbConfig, poId: string): Promise<PoDetail | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const header = await client.query<Omit<PoDetail, "items">>(GET_PO_SQL, [db.orgId, poId]);
    if (!header.rows[0]) return null;
    const items = await client.query<PoItemRow>(GET_PO_ITEMS_SQL, [db.orgId, poId]);
    return { ...header.rows[0], items: items.rows };
  });
}

export interface CreatePoInput {
  supplierId: number;
  items: { productId: number; quantity: number; unitCost?: number }[];
  notes?: string;
  expectedDate?: string;
  userId: string;
}

export interface CreatedPo {
  po_id: string;
  supplier_id: number;
  supplier_name: string;
  status: PoStatus;
  total: string;
  items: PoItemRow[];
}

/**
 * One purchase order with its lines, in one transaction: either all of it is
 * saved or none. The product's current cost is copied into the line unless the
 * caller agreed a different unit cost.
 */
export async function createPurchaseOrder(db: DbConfig, input: CreatePoInput): Promise<CreatedPo> {
  return forTenant(tenantCtx(db), async (client) => {
    const supplier = await client.query<{ supplier_name: string }>(
      `SELECT supplier_name FROM inventory.suppliers WHERE org_id = $1 AND supplier_id = $2`,
      [db.orgId, input.supplierId],
    );
    if (!supplier.rows[0]) {
      throw new BusinessInputError(
        `No supplier with id ${input.supplierId} in your company. Use list_suppliers to find it.`,
      );
    }

    const seen = new Set<number>();
    for (const item of input.items) {
      if (seen.has(item.productId)) {
        throw new BusinessInputError(
          `Product ${item.productId} appears twice. Merge it into one line with the total quantity.`,
        );
      }
      seen.add(item.productId);
    }

    const products = await client.query<{ product_id: number; product_name: string; cost_price: string }>(
      `SELECT product_id, product_name, cost_price::text AS cost_price
       FROM inventory.products
       WHERE org_id = $1 AND product_id = ANY($2::int[])`,
      [db.orgId, [...seen]],
    );
    const byId = new Map(products.rows.map((row) => [row.product_id, row]));
    const missing = [...seen].filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new BusinessInputError(
        `Unknown product id(s): ${missing.join(", ")}. Use list_products to find the real ones.`,
      );
    }

    const year = new Date().getUTCFullYear();
    const next = await client.query<{ n: number }>(
      `SELECT COALESCE(MAX(CAST(split_part(po_id, '-', 3) AS integer)), 0) + 1 AS n
       FROM inventory.purchase_orders
       WHERE org_id = $1 AND po_id LIKE $2`,
      [db.orgId, `PO-${year}-%`],
    );
    const poId = `PO-${year}-${String(next.rows[0].n).padStart(4, "0")}`;

    try {
      await client.query(
        `INSERT INTO inventory.purchase_orders
           (org_id, po_id, supplier_id, status, expected_date, notes, created_by)
         VALUES ($1, $2, $3, 'pending_approval', $4::date, $5, $6)`,
        [db.orgId, poId, input.supplierId, input.expectedDate ?? null, input.notes?.trim() ?? "", input.userId],
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new BusinessInputError("Another purchase order got the same number. Try again.");
      }
      throw err;
    }

    for (const item of input.items) {
      const product = byId.get(item.productId);
      if (!product) continue; // rejected above
      await client.query(
        `INSERT INTO inventory.purchase_order_items (org_id, po_id, product_id, quantity, unit_cost)
         VALUES ($1, $2, $3, $4, $5)`,
        [db.orgId, poId, item.productId, item.quantity, item.unitCost ?? product.cost_price],
      );
    }

    const detail = await client.query<Omit<PoDetail, "items">>(GET_PO_SQL, [db.orgId, poId]);
    const items = await client.query<PoItemRow>(GET_PO_ITEMS_SQL, [db.orgId, poId]);
    return {
      po_id: poId,
      supplier_id: input.supplierId,
      supplier_name: supplier.rows[0].supplier_name,
      status: "pending_approval",
      total: detail.rows[0].total,
      items: items.rows,
    };
  });
}

/**
 * Moves a purchase order from one status to another, refusing a move that
 * does not make sense (approving a received order) with the current status.
 */
async function transitionPo(
  db: DbConfig,
  poId: string,
  from: PoStatus[],
  to: PoStatus,
  action: string,
): Promise<{ po_id: string; status: PoStatus }> {
  return forTenant(tenantCtx(db), async (client) => {
    const current = await client.query<{ status: PoStatus }>(
      `SELECT status FROM inventory.purchase_orders WHERE org_id = $1 AND po_id = $2 FOR UPDATE`,
      [db.orgId, poId],
    );
    if (!current.rows[0]) {
      throw new BusinessInputError(
        `No purchase order "${poId}" in your company. Use list_purchase_orders to find it.`,
      );
    }
    const status = current.rows[0].status;
    if (!from.includes(status)) {
      throw new BusinessInputError(
        `Purchase order ${poId} is "${status}", so it cannot be ${action}. ` +
          `Only ${from.join(" or ")} can be ${action}.`,
      );
    }
    await client.query(
      `UPDATE inventory.purchase_orders SET status = $3, updated_at = now()
       WHERE org_id = $1 AND po_id = $2`,
      [db.orgId, poId, to],
    );
    return { po_id: poId, status: to };
  });
}

export async function approvePurchaseOrder(
  db: DbConfig,
  poId: string,
  approverId: string,
): Promise<{ po_id: string; status: PoStatus }> {
  const result = await transitionPo(db, poId, ["pending_approval"], "approved", "approved");
  return forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `UPDATE inventory.purchase_orders SET approved_by = $3, approved_at = now()
       WHERE org_id = $1 AND po_id = $2`,
      [db.orgId, poId, approverId],
    );
    return result;
  });
}

export async function markPurchaseOrderSent(
  db: DbConfig,
  poId: string,
): Promise<{ po_id: string; status: PoStatus }> {
  return transitionPo(db, poId, ["approved"], "sent", "marked sent");
}

export interface ReceivedPo {
  po_id: string;
  status: PoStatus;
  received_lines: number;
  received_units: number;
}

/**
 * Receives a whole purchase order: one stock movement per line, then the
 * status. All in one transaction, so a delivery cannot half-arrive.
 */
export async function receivePurchaseOrder(
  db: DbConfig,
  poId: string,
  userId: string,
): Promise<ReceivedPo> {
  return forTenant(tenantCtx(db), async (client) => {
    const current = await client.query<{ status: PoStatus }>(
      `SELECT status FROM inventory.purchase_orders WHERE org_id = $1 AND po_id = $2 FOR UPDATE`,
      [db.orgId, poId],
    );
    if (!current.rows[0]) {
      throw new BusinessInputError(
        `No purchase order "${poId}" in your company. Use list_purchase_orders to find it.`,
      );
    }
    const status = current.rows[0].status;
    if (status !== "approved" && status !== "sent") {
      throw new BusinessInputError(
        `Purchase order ${poId} is "${status}", so it cannot be received. ` +
          "It must be approved (or sent) first.",
      );
    }

    const lines = await client.query<{ product_id: number; quantity: number }>(
      `SELECT product_id, quantity FROM inventory.purchase_order_items
       WHERE org_id = $1 AND po_id = $2 ORDER BY product_id`,
      [db.orgId, poId],
    );
    let units = 0;
    for (const line of lines.rows) {
      await client.query(INSERT_MOVEMENT_SQL, [
        db.orgId,
        line.product_id,
        "receive",
        line.quantity,
        `Delivery for purchase order ${poId}`,
        poId,
        userId,
      ]);
      units += line.quantity;
    }

    await client.query(
      `UPDATE inventory.purchase_orders
       SET status = 'received', received_at = now(), updated_at = now()
       WHERE org_id = $1 AND po_id = $2`,
      [db.orgId, poId],
    );
    return {
      po_id: poId,
      status: "received",
      received_lines: lines.rows.length,
      received_units: units,
    };
  });
}

export async function cancelPurchaseOrder(
  db: DbConfig,
  poId: string,
  reason: string,
): Promise<{ po_id: string; status: PoStatus }> {
  const result = await transitionPo(
    db,
    poId,
    ["pending_approval", "approved", "sent"],
    "cancelled",
    "cancelled",
  );
  return forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `UPDATE inventory.purchase_orders
       SET notes = CASE WHEN $3 = '' THEN notes ELSE left(notes || E'\nCancelled: ' || $3, 2000) END,
           updated_at = now()
       WHERE org_id = $1 AND po_id = $2`,
      [db.orgId, poId, reason.trim()],
    );
    return result;
  });
}

// ---------------------------------------------------------------------------
// Dashboard building blocks
// ---------------------------------------------------------------------------

const MOVEMENT_TREND_SQL = `
  SELECT d::date::text AS day,
         COALESCE(SUM(m.quantity) FILTER (WHERE m.quantity > 0), 0)::int AS units_in,
         COALESCE(-SUM(m.quantity) FILTER (WHERE m.quantity < 0), 0)::int AS units_out
  FROM generate_series(now()::date - ($2::int - 1), now()::date, interval '1 day') d
  LEFT JOIN inventory.stock_movements m
    ON m.org_id = $1 AND m.created_at::date = d::date
  GROUP BY d
  ORDER BY d`;

export interface MovementDay {
  day: string;
  units_in: number;
  units_out: number;
}

export async function movementTrend(db: DbConfig, days = 14): Promise<MovementDay[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<MovementDay>(MOVEMENT_TREND_SQL, [
      db.orgId,
      Math.min(Math.max(Math.trunc(days), 1), 90),
    ]);
    return res.rows;
  });
}

const STOCK_VALUE_BY_CATEGORY_SQL = `
  SELECT category,
         SUM(on_hand)::int AS units,
         SUM(on_hand * cost_price)::numeric(14,2)::text AS cost_value,
         SUM(on_hand * sale_price)::numeric(14,2)::text AS sale_value
  FROM inventory.stock_on_hand
  WHERE org_id = $1 AND active
  GROUP BY category
  ORDER BY SUM(on_hand * cost_price) DESC NULLS LAST`;

export interface CategoryValue {
  category: string;
  units: number;
  cost_value: string;
  sale_value: string;
}

export async function stockValueByCategory(db: DbConfig): Promise<CategoryValue[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<CategoryValue>(STOCK_VALUE_BY_CATEGORY_SQL, [db.orgId]);
    return res.rows;
  });
}

const PO_PIPELINE_SQL = `
  SELECT status, count(*)::int AS orders,
         COALESCE(SUM(items.total), 0)::numeric(14,2)::text AS value
  FROM inventory.purchase_orders po
  LEFT JOIN LATERAL (
    SELECT SUM(quantity * unit_cost) AS total
    FROM inventory.purchase_order_items i
    WHERE i.org_id = po.org_id AND i.po_id = po.po_id
  ) items ON true
  WHERE po.org_id = $1
  GROUP BY status
  ORDER BY status`;

export interface PipelineRow {
  status: string;
  orders: number;
  value: string;
}

export async function poPipeline(db: DbConfig): Promise<PipelineRow[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<PipelineRow>(PO_PIPELINE_SQL, [db.orgId]);
    return res.rows;
  });
}

const SUPPLIER_PERFORMANCE_SQL = `
  SELECT sup.supplier_id, sup.supplier_name, sup.lead_time_days,
         count(DISTINCT p.product_id)::int AS products,
         count(DISTINCT po.po_id) FILTER (WHERE po.status IN ('pending_approval','approved','sent'))::int AS open_orders,
         count(DISTINCT po.po_id) FILTER (WHERE po.status = 'received')::int AS received_orders,
         COALESCE(SUM(i.quantity * i.unit_cost) FILTER (WHERE po.status = 'received'), 0)::numeric(14,2)::text AS received_value
  FROM inventory.suppliers sup
  LEFT JOIN inventory.products p ON p.org_id = sup.org_id AND p.supplier_id = sup.supplier_id
  LEFT JOIN inventory.purchase_orders po ON po.org_id = sup.org_id AND po.supplier_id = sup.supplier_id
  LEFT JOIN inventory.purchase_order_items i ON i.org_id = po.org_id AND i.po_id = po.po_id
  WHERE sup.org_id = $1
  GROUP BY sup.supplier_id, sup.supplier_name, sup.lead_time_days
  ORDER BY received_value DESC, sup.supplier_name`;

export async function supplierPerformance(db: DbConfig): Promise<Record<string, unknown>[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query(SUPPLIER_PERFORMANCE_SQL, [db.orgId]);
    return res.rows;
  });
}

// ---------------------------------------------------------------------------
// Company settings (Neon, under RLS; cached in KV by company-settings.ts)
// ---------------------------------------------------------------------------

export interface CompanySettings {
  org_id: string;
  currency: string;
  fiscal_year_start_month: number;
  low_stock_buffer_pct: number;
  default_lead_time_days: number;
  reorder_rules: string;
  approver_roles: string;
  updated_at: string;
}

export interface CompanySettingsPatch {
  currency?: string;
  fiscalYearStartMonth?: number;
  lowStockBufferPct?: number;
  defaultLeadTimeDays?: number;
  reorderRules?: string;
  approverRoles?: string;
}

const SETTINGS_COLUMNS = `
  org_id, currency, fiscal_year_start_month, low_stock_buffer_pct,
  default_lead_time_days, reorder_rules, approver_roles, updated_at::text AS updated_at`;

const GET_COMPANY_SETTINGS_SQL = `
  SELECT ${SETTINGS_COLUMNS} FROM inventory.company_settings WHERE org_id = $1`;

const CREATE_DEFAULT_SETTINGS_SQL = `
  INSERT INTO inventory.company_settings (org_id)
  VALUES ($1)
  ON CONFLICT (org_id) DO UPDATE SET org_id = EXCLUDED.org_id
  WHERE inventory.company_settings.org_id = $1
  RETURNING ${SETTINGS_COLUMNS}`;

const UPDATE_COMPANY_SETTINGS_SQL = `
  INSERT INTO inventory.company_settings
    (org_id, currency, fiscal_year_start_month, low_stock_buffer_pct,
     default_lead_time_days, reorder_rules, approver_roles)
  VALUES ($1, COALESCE($2, 'PKR'), COALESCE($3, 7), COALESCE($4, 0),
          COALESCE($5, 7), COALESCE($6, ''), COALESCE($7, 'manager'))
  ON CONFLICT (org_id) DO UPDATE SET
    currency = COALESCE($2, inventory.company_settings.currency),
    fiscal_year_start_month = COALESCE($3, inventory.company_settings.fiscal_year_start_month),
    low_stock_buffer_pct = COALESCE($4, inventory.company_settings.low_stock_buffer_pct),
    default_lead_time_days = COALESCE($5, inventory.company_settings.default_lead_time_days),
    reorder_rules = COALESCE($6, inventory.company_settings.reorder_rules),
    approver_roles = COALESCE($7, inventory.company_settings.approver_roles),
    updated_at = now()
  WHERE inventory.company_settings.org_id = $1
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
      patch.lowStockBufferPct ?? null,
      patch.defaultLeadTimeDays ?? null,
      patch.reorderRules ?? null,
      patch.approverRoles ?? null,
    ]);
    return res.rows[0];
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "23505"
  );
}

/**
 * Every SQL statement that reads or writes a company's business rows.
 * test/query-tenant-filter.test.ts asserts each one still filters by org_id:
 * row-level security would hide a missing filter at runtime, so only a check
 * of the queries themselves can catch that bug.
 */
export const TENANT_SCOPED_SQL: { name: string; sql: string }[] = [
  { name: "list_products", sql: LIST_PRODUCTS_SQL },
  { name: "get_product", sql: GET_PRODUCT_SQL },
  { name: "recent_movements", sql: RECENT_MOVEMENTS_SQL },
  { name: "find_product_by_sku", sql: FIND_PRODUCT_BY_SKU_SQL },
  { name: "update_product", sql: UPDATE_PRODUCT_SQL },
  { name: "list_suppliers", sql: LIST_SUPPLIERS_SQL },
  { name: "get_supplier", sql: GET_SUPPLIER_SQL },
  { name: "update_supplier", sql: UPDATE_SUPPLIER_SQL },
  { name: "list_stock", sql: LIST_STOCK_SQL },
  { name: "stock_totals", sql: STOCK_TOTALS_SQL },
  { name: "list_purchase_orders", sql: LIST_POS_SQL },
  { name: "get_purchase_order", sql: GET_PO_SQL },
  { name: "get_purchase_order_items", sql: GET_PO_ITEMS_SQL },
  { name: "movement_trend", sql: MOVEMENT_TREND_SQL },
  { name: "stock_value_by_category", sql: STOCK_VALUE_BY_CATEGORY_SQL },
  { name: "po_pipeline", sql: PO_PIPELINE_SQL },
  { name: "supplier_performance", sql: SUPPLIER_PERFORMANCE_SQL },
  { name: "get_company_settings", sql: GET_COMPANY_SETTINGS_SQL },
  { name: "create_default_settings", sql: CREATE_DEFAULT_SETTINGS_SQL },
  { name: "update_company_settings", sql: UPDATE_COMPANY_SETTINGS_SQL },
];
