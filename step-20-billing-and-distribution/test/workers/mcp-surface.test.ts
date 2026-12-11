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
  DRAFT_ORDER_URI,
  IMPORT_STATUS_URI,
  ORDER_FORM_URI,
  ORDERS_TABLE_URI,
  SALES_CHART_URI,
  SALES_REPORT_URI,
  WIDGET_URIS,
} from "../../src/widgets/uris";
import evalSet from "../../evals/prompts.json";
import { fakeBilling } from "../billing/fakes";

/**
 * The MCP surface (tools and resources) served inside the Workers runtime.
 * It uses this Worker's real Durable Object binding, and never the database:
 * only tools that do not query Postgres are called here.
 */
const tenant: TenantContext = {
  orgId: "workers-a",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-workers",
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
    userState: env.USER_STATE.get(
      env.USER_STATE.idFromName("org:workers-a:user:user-1"),
    ),
    embeddingEnv: { EMBEDDER: "test" },
    importQueue: env.IMPORT_QUEUE,
    salesReportWorkflow: env.SALES_REPORT,
    billing: fakeBilling(tenant).billing,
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
      // One tool per business capability, from reading orders to billing later.
      expect(names).toEqual(
        expect.arrayContaining([
          "list_orders",
          "get_sales_summary",
          "create_order",
          "answer_business_question",
          "search_sales_policy",
          "subscribe_events",
          "start_sales_report",
        ]),
      );

      const { resources } = await client.listResources();
      const uris = resources.map((resource) => resource.uri);
      expect(uris).toEqual(
        expect.arrayContaining([...WIDGET_URIS, "company://settings"]),
      );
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
      expect(widgetUri("list_orders")).toBe(ORDERS_TABLE_URI);
      expect(widgetUri("get_sales_summary")).toBe(SALES_CHART_URI);
      expect(widgetUri("create_order")).toBe(ORDER_FORM_URI);
      expect(widgetUri("get_sales_dashboard")).toBe(DASHBOARD_URI);
      expect(widgetUri("view_draft")).toBe(DRAFT_ORDER_URI);
      expect(widgetUri("get_import_status")).toBe(IMPORT_STATUS_URI);
      expect(widgetUri("get_report_status")).toBe(SALES_REPORT_URI);
    } finally {
      await client.close();
    }
  });

  it("evals every tool the server actually serves", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const served = new Set(tools.map((tool) => tool.name));
      expect(evalSet.prompts).toHaveLength(32);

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

  it("calls a Durable Object-backed tool over MCP", async () => {
    const client = await connect();
    try {
      const result = await client.callTool({
        name: "subscribe_events",
        arguments: { subscriptions: [{ eventType: "order.created" }] },
      });
      expect(result.isError).toBeFalsy();
      const structured = result.structuredContent as {
        subscriptions: { eventType: string }[];
      };
      expect(structured.subscriptions.map((entry) => entry.eventType)).toEqual(["order.created"]);
    } finally {
      await client.close();
    }
  });
});
