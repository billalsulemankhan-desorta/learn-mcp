import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BusinessInputError,
  createProduct,
  getProduct,
  listProducts,
  updateProduct,
  type DbConfig,
  type ProductRow,
} from "../db/inventory";
import { isManager, type TenantContext } from "../tenant";

export interface ProductToolDeps {
  db: DbConfig;
  tenant: TenantContext;
}

const productSchema = z.object({
  product_id: z.number(),
  sku: z.string(),
  product_name: z.string(),
  category: z.string(),
  unit: z.string(),
  reorder_point: z.number(),
  reorder_quantity: z.number(),
  cost_price: z.string(),
  sale_price: z.string(),
  supplier_id: z.number().nullable(),
  supplier_name: z.string().nullable(),
  active: z.boolean(),
  on_hand: z.number(),
  needs_reorder: z.boolean(),
});

const movementSchema = z.object({
  movement_id: z.string(),
  movement_type: z.string(),
  quantity: z.number(),
  reason: z.string(),
  reference: z.string(),
  created_by: z.string(),
  created_at: z.string(),
});

function forbidden(role: string, tool: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Forbidden (403): ${tool} changes the catalog and requires the manager role. You are "${role}" in this company.`,
      },
    ],
  };
}

function recoverable(err: unknown) {
  if (err instanceof BusinessInputError) {
    return { isError: true as const, content: [{ type: "text" as const, text: err.message }] };
  }
  throw err;
}

function productLine(product: ProductRow): string {
  return (
    `${product.sku} - ${product.product_name} (${product.category}): ` +
    `${product.on_hand} ${product.unit}(s) on hand, reorder at ${product.reorder_point}` +
    (product.needs_reorder ? " [LOW]" : "") +
    (product.supplier_name ? `, supplier ${product.supplier_name}` : ", no supplier")
  );
}

export function registerProductTools(server: McpServer, deps: ProductToolDeps): void {
  const { db, tenant } = deps;

  server.registerTool(
    "list_products",
    {
      title: "List products",
      description:
        "Read-only. Lists the signed-in company's product catalog with stock on hand, prices, reorder rules " +
        "and supplier. Filter by a text search (name or SKU), category, supplier or low stock. Use it to find " +
        "a product id or SKU before calling a write tool; use get_stock_levels when the user wants the stock " +
        "table screen instead.",
      inputSchema: z.object({
        search: z.string().trim().min(1).max(100).optional().describe("Part of a product name or SKU."),
        category: z.string().trim().min(1).max(80).optional().describe("An exact category name."),
        supplierId: z.number().int().positive().optional().describe("Only products from this supplier."),
        lowStockOnly: z.boolean().optional().describe("Only products at or below their reorder point."),
        limit: z.number().int().min(1).max(100).optional().describe("How many products (default 50)."),
      }),
      outputSchema: z.object({
        count: z.number(),
        products: z.array(productSchema),
        summary: z.string(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (options) => {
      const products = await listProducts(db, options);
      return {
        content: [
          {
            type: "text",
            text:
              products.length === 0
                ? "No products match those filters."
                : products.map(productLine).join("\n"),
          },
        ],
        structuredContent: {
          count: products.length,
          products,
          summary: `${products.length} product(s) for your company.`,
        },
      };
    },
  );

  server.registerTool(
    "get_product",
    {
      title: "Get one product",
      description:
        "Read-only. Returns one product by its numeric id: prices, reorder rule, supplier, stock on hand and " +
        "its ten most recent stock movements. Use it when the user asks about one item's history.",
      inputSchema: z.object({
        productId: z.number().int().positive().describe("The product id from list_products or get_stock_levels."),
        movementLimit: z.number().int().min(1).max(50).optional().describe("How many movements (default 10)."),
      }),
      outputSchema: z.object({
        product: productSchema,
        movements: z.array(movementSchema),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ productId, movementLimit }) => {
      const result = await getProduct(db, productId, movementLimit);
      if (!result) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `No product with id ${productId} in your company. Use list_products to find it.`,
            },
          ],
        };
      }
      const movementLines = result.movements.map(
        (movement) =>
          `- ${movement.created_at.slice(0, 10)} ${movement.movement_type} ${movement.quantity > 0 ? "+" : ""}${movement.quantity}` +
          `${movement.reason ? ` (${movement.reason})` : ""}${movement.reference ? ` ref ${movement.reference}` : ""}`,
      );
      return {
        content: [
          {
            type: "text",
            text:
              `${productLine(result.product)}\n\nRecent movements:\n` +
              (movementLines.join("\n") || "- none yet"),
          },
        ],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "create_product",
    {
      title: "Create a product",
      description:
        "Manager only. Adds one product to the company's catalog. The SKU and name must be new in this " +
        "company. Opening stock, when given, is recorded as the first stock movement in the same transaction, " +
        "so stock never exists without a ledger row.",
      inputSchema: z.object({
        sku: z.string().trim().min(1).max(40).describe("The company's own code, such as RICE-5KG."),
        productName: z.string().trim().min(1).max(120),
        category: z.string().trim().min(1).max(80),
        unit: z.string().trim().min(1).max(20).optional().describe("bag, box, kg... (default unit)"),
        reorderPoint: z.number().int().min(0).max(1_000_000).optional(),
        reorderQuantity: z.number().int().min(0).max(1_000_000).optional(),
        costPrice: z.number().min(0).max(10_000_000).optional(),
        salePrice: z.number().min(0).max(10_000_000).optional(),
        supplierId: z.number().int().positive().optional().describe("From list_suppliers."),
        openingStock: z.number().int().min(0).max(1_000_000).optional(),
      }),
      outputSchema: z.object({ product: productSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "create_product");
      try {
        const product = await createProduct(db, { ...input, userId: tenant.userId });
        return {
          content: [{ type: "text", text: `Created ${productLine(product)}.` }],
          structuredContent: { product },
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );

  server.registerTool(
    "update_product",
    {
      title: "Update a product",
      description:
        "Manager only. Changes one product's name, category, reorder rule, prices, supplier or active flag. " +
        "Only the fields you pass change. Stock is never edited here: use record_stock_movement.",
      inputSchema: z.object({
        productId: z.number().int().positive(),
        productName: z.string().trim().min(1).max(120).optional(),
        category: z.string().trim().min(1).max(80).optional(),
        unit: z.string().trim().min(1).max(20).optional(),
        reorderPoint: z.number().int().min(0).max(1_000_000).optional(),
        reorderQuantity: z.number().int().min(0).max(1_000_000).optional(),
        costPrice: z.number().min(0).max(10_000_000).optional(),
        salePrice: z.number().min(0).max(10_000_000).optional(),
        supplierId: z.number().int().positive().nullable().optional().describe("Set a supplier, or null to clear it."),
        active: z.boolean().optional(),
      }),
      outputSchema: z.object({ product: productSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "update_product");
      try {
        const product = await updateProduct(db, input);
        return {
          content: [{ type: "text", text: `Updated ${productLine(product)}.` }],
          structuredContent: { product },
        };
      } catch (err) {
        return recoverable(err);
      }
    },
  );
}
