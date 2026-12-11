import { env } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { createServer } from "../../src/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import {
  DASHBOARD_URI,
  IMPORT_STATUS_URI,
  PO_CARD_URI,
  PO_DRAFT_URI,
  REORDER_FORM_URI,
  STOCK_TABLE_URI,
  WIDGET_URIS,
} from "../../src/widgets/uris";
import evalSet from "../../evals/prompts.json";

/**
 * The MCP surface (tools and resources) served inside the Workers runtime.
 * It uses this Worker's real Durable Object binding, and never the database:
 * only tools that do not query Postgres are called here.
 */
const tenant: TenantContext = {
  orgId: "workers-a",
  userId: "user-1",
  role: "admin",
  requestId: "req-workers",
};

const memorySettings: SettingsCache = {
  get: async () => null,
  put: async () => {},
  delete: async () => {},
};

async function connect(userId = "user-1") {
  const server = createServer({
    authCtx: { ...tenant, userId },
    db: env.learn_mcp_step_21_auth,
    // Never reached: no test here calls a database-backed tool.
    databaseUrl: "postgresql://unused",
    settingsCache: memorySettings,
    directory: {} as CompanyDirectory,
    userState: env.USER_STATE.get(env.USER_STATE.idFromName(`org:workers-a:user:${userId}`)),
    importQueue: env.IMPORT_QUEUE,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "workers-mcp-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

describe("the MCP surface in the Workers runtime", () => {
  it("lists every tool and every widget resource", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name);
      // One tool per business capability, from reading stock to purchasing.
      expect(names).toEqual(
        expect.arrayContaining([
          "get_stock_levels",
          "list_products",
          "record_stock_movement",
          "list_suppliers",
          "get_reorder_suggestions",
          "create_purchase_order",
          "approve_purchase_order",
          "view_po_draft",
          "import_stock_csv",
          "get_inventory_dashboard",
        ]),
      );

      const { resources } = await client.listResources();
      const uris = resources.map((resource) => resource.uri);
      expect(uris).toEqual(expect.arrayContaining([...WIDGET_URIS, "company://settings"]));
    } finally {
      await client.close();
    }
  });

  it("points the screen-backed tools at their widget", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const widgetUri = (name: string): string | undefined => {
        const tool = tools.find((entry) => entry.name === name);
        const meta = (tool?._meta ?? {}) as { ui?: { resourceUri?: string } };
        return meta.ui?.resourceUri;
      };
      expect(widgetUri("get_stock_levels")).toBe(STOCK_TABLE_URI);
      expect(widgetUri("get_reorder_suggestions")).toBe(REORDER_FORM_URI);
      expect(widgetUri("get_purchase_order")).toBe(PO_CARD_URI);
      expect(widgetUri("get_inventory_dashboard")).toBe(DASHBOARD_URI);
      expect(widgetUri("view_po_draft")).toBe(PO_DRAFT_URI);
      expect(widgetUri("get_import_status")).toBe(IMPORT_STATUS_URI);
    } finally {
      await client.close();
    }
  });

  it("evals every tool the server actually serves", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const served = new Set(tools.map((tool) => tool.name));
      expect(evalSet.prompts).toHaveLength(25);

      // A renamed or removed tool must update evals/prompts.json in the same
      // change, otherwise the eval set silently stops testing it.
      const unknown = evalSet.prompts
        .filter((entry) => entry.expect.tool && !served.has(entry.expect.tool))
        .map((entry) => `${entry.id}: ${entry.expect.tool}`);
      expect(unknown).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("reads the per-user purchase-order draft from its Durable Object over MCP", async () => {
    // Seed the object directly, then prove the MCP tool reads the same state.
    const stub = env.USER_STATE.get(env.USER_STATE.idFromName("org:workers-a:user:draft-mcp"));
    await stub.addItem(
      { productId: 7, sku: "TEA-950G", productName: "Tea 950g", quantity: 3 },
      { supplierId: 2, supplierName: "Lahore Foods Co" },
    );

    const client = await connect("draft-mcp");
    try {
      const result = await client.callTool({ name: "view_po_draft", arguments: {} });
      expect(result.isError).toBeFalsy();
      const draft = (result.structuredContent as { draft: { supplierName: string; items: unknown[] } }).draft;
      expect(draft.supplierName).toBe("Lahore Foods Co");
      expect(draft.items).toEqual([
        { productId: 7, sku: "TEA-950G", productName: "Tea 950g", quantity: 3 },
      ]);
    } finally {
      await client.close();
    }
  });
});
