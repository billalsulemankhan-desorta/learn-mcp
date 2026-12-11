import { env } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, it } from "vitest";
import { createServer } from "../../src/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import {
  DASHBOARD_INTENT_IDS,
  DASHBOARD_TOOL_INTENT_IDS,
  INTENT_CATALOG,
} from "../../src/dashboard/intents";
import {
  DASHBOARD_URI,
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  SALES_REPORT_URI,
  WIDGET_URIS,
} from "../../src/widgets/uris";
import dashboardSet from "../../evals/dashboard.json";
import { fakeBilling } from "../billing/fakes";

/**
 * The dashboard surface served inside the Workers runtime: the widget library,
 * the intent-driven tool, and the eval set pointing at both. It never touches
 * the database (it lists tools and resources only).
 */
const tenant: TenantContext = {
  orgId: "workers-a",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-dashboard",
};

const memorySettings: SettingsCache = {
  get: async () => null,
  put: async () => {},
  delete: async () => {},
};

async function connect() {
  const server = createServer({
    authCtx: tenant,
    db: env.learn_mcp_step_20_auth,
    // Never reached: no test here calls a database-backed tool.
    databases: { HYPERDRIVE: { connectionString: "postgresql://unused" } },
    settingsCache: memorySettings,
    directory: {} as CompanyDirectory,
    userState: env.USER_STATE.get(env.USER_STATE.idFromName("org:workers-a:user:user-1")),
    embeddingEnv: { EMBEDDER: "test" },
    importQueue: env.IMPORT_QUEUE,
    salesReportWorkflow: env.SALES_REPORT,
    billing: fakeBilling(tenant).billing,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "workers-dashboard-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

type Meta = { ui?: { resourceUri?: string } };

describe("the dashboard surface in the Workers runtime", () => {
  it("registers the whole widget library and links the screens to their tools", async () => {
    const client = await connect();
    try {
      const { resources } = await client.listResources();
      const uris = resources.map((resource) => resource.uri);
      for (const uri of WIDGET_URIS) expect(uris, uri).toContain(uri);

      const { tools } = await client.listTools();
      const widgetUri = (name: string): string | undefined =>
        ((tools.find((tool) => tool.name === name)?._meta ?? {}) as Meta).ui?.resourceUri;
      expect(widgetUri("get_sales_dashboard")).toBe(DASHBOARD_URI);
      expect(widgetUri("view_draft")).toBe(DRAFT_ORDER_URI);
      expect(widgetUri("get_import_status")).toBe(IMPORT_STATUS_URI);
      expect(widgetUri("get_report_status")).toBe(SALES_REPORT_URI);
    } finally {
      await client.close();
    }
  });

  it("serves every tool, widget and intent in the catalog", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const { resources } = await client.listResources();
      const servedTools = new Set(tools.map((tool) => tool.name));
      const servedWidgets = new Set(resources.map((resource) => resource.uri));

      for (const id of DASHBOARD_INTENT_IDS) {
        for (const tool of INTENT_CATALOG[id].tools) expect(servedTools, id).toContain(tool);
        for (const widget of INTENT_CATALOG[id].widgets) expect(servedWidgets, id).toContain(widget);
      }

      const dashboard = tools.find((tool) => tool.name === "get_sales_dashboard");
      const intentEnum = (
        dashboard?.inputSchema as
          | { properties?: { intent?: { enum?: readonly string[] } } }
          | undefined
      )?.properties?.intent?.enum;
      for (const id of DASHBOARD_TOOL_INTENT_IDS) expect(intentEnum, id).toContain(id);
    } finally {
      await client.close();
    }
  });

  it("serves every widget as an MCP Apps HTML resource", async () => {
    const client = await connect();
    try {
      // The bundle is one file per screen; data-widget is what picks the screen.
      const keys: Record<string, string> = {
        [DASHBOARD_URI]: "dashboard",
        [DRAFT_ORDER_URI]: "draft-order",
        [IMPORT_STATUS_URI]: "import-status",
        [SALES_REPORT_URI]: "sales-report",
      };
      for (const [uri, key] of Object.entries(keys)) {
        const result = await client.readResource({ uri });
        const content = result.contents[0] as { mimeType?: string; text?: string };
        expect(content.mimeType, uri).toBe(RESOURCE_MIME_TYPE);
        expect(content.text, uri).toContain(`data-widget="${key}"`);
      }
    } finally {
      await client.close();
    }
  });

  it("keeps the dashboard eval set honest against the served surface", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const { resources } = await client.listResources();
      const servedTools = new Set(tools.map((tool) => tool.name));
      const servedWidgets = new Set(resources.map((resource) => resource.uri));

      for (const prompt of dashboardSet.prompts) {
        for (const tool of prompt.expect.tools) expect(servedTools, prompt.id).toContain(tool);
        for (const widget of prompt.expect.widgets) expect(servedWidgets, prompt.id).toContain(widget);
        if (prompt.expect.intent) {
          expect(DASHBOARD_TOOL_INTENT_IDS, prompt.id).toContain(prompt.expect.intent as never);
        }
      }
    } finally {
      await client.close();
    }
  });
});
