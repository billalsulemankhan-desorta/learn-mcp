import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { registerCompanyTools } from "../../src/tools/company";
import { registerProductTools } from "../../src/tools/products";
import { registerStockTools } from "../../src/tools/stock";
import { registerSupplierTools } from "../../src/tools/suppliers";
import { registerPurchaseOrderTools } from "../../src/tools/purchase-orders";
import { registerDraftTools } from "../../src/tools/draft";
import { registerImportTools } from "../../src/tools/imports";
import { registerInventoryDashboard } from "../../src/tools/dashboard";
import { registerCompanySettingsResource } from "../../src/resources/company-settings";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "admin",
  requestId: "req-1",
};

const db = {
  prepare() {
    throw new Error("The database must not be queried while registering tools.");
  },
} as unknown as D1Database;

const settingsCache: SettingsCache = {
  get: async () => null,
  put: async () => {},
  delete: async () => {},
};

const directory = {} as CompanyDirectory;

interface CapturedTool {
  name: string;
  description?: string;
  inputSchema?: z.ZodType;
  annotations?: Record<string, unknown>;
}

interface CapturedResource {
  name: string;
  uri: unknown;
}

function captureServer(): {
  server: McpServer;
  tools: CapturedTool[];
  resources: CapturedResource[];
} {
  const tools: CapturedTool[] = [];
  const resources: CapturedResource[] = [];
  const server = {
    registerTool(name: string, config: CapturedTool) {
      tools.push({ ...config, name });
    },
    registerResource(name: string, uri: unknown) {
      resources.push({ name, uri });
    },
  } as unknown as McpServer;
  return { server, tools, resources };
}

const inventoryDb = { databaseUrl: "postgresql://unused", orgId: tenant.orgId };
const checkWriteLimit = async () => null;

function registerEverything() {
  const captured = captureServer();
  const { server } = captured;
  registerProductTools(server, { db: inventoryDb, tenant });
  registerStockTools(server, { db: inventoryDb, tenant, checkWriteLimit });
  registerSupplierTools(server, { db: inventoryDb, tenant });
  registerPurchaseOrderTools(server, { db: inventoryDb, tenant, checkWriteLimit });
  registerDraftTools(server, {
    db: inventoryDb,
    tenant,
    userState: {} as never,
    checkWriteLimit,
  });
  registerImportTools(server, {
    db: inventoryDb,
    tenant,
    queue: { sendBatch: async () => [] } as never,
    checkWriteLimit,
  });
  registerInventoryDashboard(server, inventoryDb);
  registerCompanyTools(server, {
    tenant,
    directory,
    inventoryDb,
    settingsCache,
    checkWriteLimit,
  });
  registerCompanySettingsResource(server, { tenant, inventoryDb, settingsCache });
  return captured;
}

const FORBIDDEN_INPUT_FIELDS = [
  "orgId",
  "org_id",
  "userId",
  "user_id",
  "organizationId",
  "organization_id",
  "company",
  "companyId",
  "tenant",
  "tenantId",
];

describe("tool input schemas", () => {
  it("never accept a company or user id as input", () => {
    const { tools } = registerEverything();
    expect(tools.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const tool of tools) {
      const schema = tool.inputSchema;
      if (!(schema instanceof z.ZodObject)) continue;
      for (const key of Object.keys(schema.shape)) {
        if (FORBIDDEN_INPUT_FIELDS.includes(key)) offenders.push(`${tool.name}.${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("gives every tool a description and annotations", () => {
    const { tools } = registerEverything();
    for (const tool of tools) {
      expect(tool.description, `${tool.name} has no description`).toBeTruthy();
      expect(tool.annotations, `${tool.name} has no annotations`).toBeTruthy();
    }
  });

  it("marks every tool that changes data as not read-only", () => {
    const { tools } = registerEverything();
    const writers = [
      "create_product",
      "update_product",
      "record_stock_movement",
      "create_supplier",
      "update_supplier",
      "create_purchase_order",
      "approve_purchase_order",
      "receive_purchase_order",
      "cancel_purchase_order",
      "add_to_po_draft",
      "submit_po_draft",
      "import_stock_csv",
    ];
    for (const name of writers) {
      const tool = tools.find((entry) => entry.name === name);
      expect(tool, name).toBeTruthy();
      expect(tool?.annotations?.readOnlyHint, name).toBe(false);
    }
  });

  it("serves company settings at a fixed resource URI", () => {
    const { resources } = registerEverything();
    expect(resources).toHaveLength(1);
    expect(resources[0].uri).toBe("company://settings");
  });
});
