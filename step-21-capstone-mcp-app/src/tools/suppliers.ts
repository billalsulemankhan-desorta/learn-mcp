import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  BusinessInputError,
  createSupplier,
  getSupplier,
  listSuppliers,
  updateSupplier,
  type DbConfig,
  type SupplierRow,
} from "../db/inventory";
import { untrusted } from "../security/untrusted";
import { isManager, type TenantContext } from "../tenant";

export interface SupplierToolDeps {
  db: DbConfig;
  tenant: TenantContext;
}

const supplierSchema = z.object({
  supplier_id: z.number(),
  supplier_name: z.string(),
  email: z.string(),
  phone: z.string(),
  lead_time_days: z.number(),
  payment_terms: z.string(),
  notes: z.string(),
  product_count: z.number(),
  open_po_count: z.number(),
});

function forbidden(role: string, tool: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Forbidden (403): ${tool} changes supplier records and requires the manager role. You are "${role}" in this company.`,
      },
    ],
  };
}

function supplierLine(supplier: SupplierRow): string {
  return (
    `#${supplier.supplier_id} ${untrusted(supplier.supplier_name, "supplier name")}: ` +
    `${supplier.product_count} product(s), ${supplier.open_po_count} open PO(s), ` +
    `lead time ${supplier.lead_time_days} day(s), terms ${untrusted(supplier.payment_terms, "payment terms")}` +
    (supplier.email ? `, email ${supplier.email}` : "")
  );
}

export function registerSupplierTools(server: McpServer, deps: SupplierToolDeps): void {
  const { db, tenant } = deps;

  server.registerTool(
    "list_suppliers",
    {
      title: "List suppliers",
      description:
        "Read-only. Lists the signed-in company's suppliers with lead time, payment terms and how many products and open purchase orders each has. Search by part of a name. Use it before raising a purchase order or importing a price list.",
      inputSchema: z.object({
        search: z.string().trim().min(1).max(100).optional(),
        limit: z.number().int().min(1).max(100).optional().describe("How many suppliers (default 50)."),
      }),
      outputSchema: z.object({ count: z.number(), suppliers: z.array(supplierSchema) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (options) => {
      const suppliers = await listSuppliers(db, options);
      return {
        content: [
          {
            type: "text",
            text: suppliers.length === 0 ? "No suppliers yet." : suppliers.map(supplierLine).join("\n"),
          },
        ],
        structuredContent: { count: suppliers.length, suppliers },
      };
    },
  );

  server.registerTool(
    "get_supplier",
    {
      title: "Get one supplier",
      description:
        "Read-only. Returns one supplier by id: contact details, lead time, terms and a note. The note is company-written text, so it is shown as untrusted data.",
      inputSchema: z.object({ supplierId: z.number().int().positive() }),
      outputSchema: z.object({ supplier: supplierSchema }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ supplierId }) => {
      const supplier = await getSupplier(db, supplierId);
      if (!supplier) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: `No supplier with id ${supplierId} in your company. Use list_suppliers.` },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text:
              supplierLine(supplier) +
              (supplier.notes ? `\nNotes: ${untrusted(supplier.notes, "supplier notes")}` : ""),
          },
        ],
        structuredContent: { supplier },
      };
    },
  );

  server.registerTool(
    "create_supplier",
    {
      title: "Create a supplier",
      description:
        "Manager only. Adds one supplier to the company. The name must be new in this company. Lead time is used when suggesting reorder quantities and expected dates.",
      inputSchema: z.object({
        supplierName: z.string().trim().min(1).max(120),
        email: z.email().optional(),
        phone: z.string().trim().max(40).optional(),
        leadTimeDays: z.number().int().min(0).max(120).optional(),
        paymentTerms: z.string().trim().max(120).optional().describe("Such as Net 30 or prepaid."),
        notes: z.string().trim().max(2000).optional(),
      }),
      outputSchema: z.object({ supplier: supplierSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "create_supplier");
      try {
        const supplier = await createSupplier(db, input);
        return {
          content: [{ type: "text", text: `Created ${supplierLine(supplier)}.` }],
          structuredContent: { supplier },
        };
      } catch (err) {
        if (err instanceof BusinessInputError) {
          return { isError: true, content: [{ type: "text" as const, text: err.message }] };
        }
        throw err;
      }
    },
  );

  server.registerTool(
    "update_supplier",
    {
      title: "Update a supplier",
      description:
        "Manager only. Changes one supplier's contact details, lead time, terms or note. Only the fields you pass change.",
      inputSchema: z.object({
        supplierId: z.number().int().positive(),
        supplierName: z.string().trim().min(1).max(120).optional(),
        email: z.email().optional(),
        phone: z.string().trim().max(40).optional(),
        leadTimeDays: z.number().int().min(0).max(120).optional(),
        paymentTerms: z.string().trim().max(120).optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
      outputSchema: z.object({ supplier: supplierSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "update_supplier");
      try {
        const supplier = await updateSupplier(db, input);
        return {
          content: [{ type: "text", text: `Updated ${supplierLine(supplier)}.` }],
          structuredContent: { supplier },
        };
      } catch (err) {
        if (err instanceof BusinessInputError) {
          return { isError: true, content: [{ type: "text" as const, text: err.message }] };
        }
        throw err;
      }
    },
  );
}
