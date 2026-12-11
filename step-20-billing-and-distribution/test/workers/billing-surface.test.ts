import { env } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { createServer } from "../../src/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { MY_PLAN_URI } from "../../src/widgets/uris";
import { fakeBilling } from "../billing/fakes";

const tenant: TenantContext = {
  orgId: "workers-billing",
  userId: "user-billing",
  role: "owner",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-billing",
};

const memorySettings: SettingsCache = {
  get: async () => null,
  put: async () => {},
  delete: async () => {},
};

async function connect() {
  const fake = fakeBilling(tenant);
  const server = createServer({
    authCtx: tenant,
    db: env.learn_mcp_step_20_auth,
    // The plan store is faked; no test here touches Postgres.
    databases: { HYPERDRIVE: { connectionString: "postgresql://unused" } },
    settingsCache: memorySettings,
    directory: {} as CompanyDirectory,
    userState: env.USER_STATE.get(env.USER_STATE.idFromName("org:workers-billing:user:user-billing")),
    embeddingEnv: { EMBEDDER: "test" },
    importQueue: env.IMPORT_QUEUE,
    salesReportWorkflow: env.SALES_REPORT,
    billing: fake.billing,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "workers-billing-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, fake };
}

describe("the billing surface in the Workers runtime", () => {
  it("serves get_my_plan with its widget and no checkout inside it", async () => {
    const { client } = await connect();
    try {
      const { tools } = await client.listTools();
      const tool = tools.find((entry) => entry.name === "get_my_plan");
      expect(tool).toBeTruthy();
      const meta = (tool?._meta ?? {}) as { ui?: { resourceUri?: string } };
      expect(meta.ui?.resourceUri).toBe(MY_PLAN_URI);

      const { resources } = await client.listResources();
      expect(resources.map((resource) => resource.uri)).toContain(MY_PLAN_URI);

      const result = await client.callTool({ name: "get_my_plan", arguments: {} });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        planId: "free",
        limit: 50,
        used: 0,
        upgradeLinks: true,
      });
    } finally {
      await client.close();
    }
  });

  it("counts a metered call in the company's counter, then shows it", async () => {
    const { client } = await connect();
    try {
      const inbox = await client.callTool({ name: "check_event_inbox", arguments: {} });
      expect(inbox.isError).toBeFalsy();

      const result = await client.callTool({ name: "get_my_plan", arguments: {} });
      expect(result.structuredContent).toMatchObject({ used: 1, remaining: 49 });
    } finally {
      await client.close();
    }
  });

  it("serves the plan widget as an MCP Apps HTML resource", async () => {
    const { client } = await connect();
    try {
      const result = await client.readResource({ uri: MY_PLAN_URI });
      const content = result.contents[0] as { mimeType?: string; text?: string };
      expect(content.mimeType).toBe("text/html;profile=mcp-app");
      expect(content.text).toContain('data-widget="my-plan"');
    } finally {
      await client.close();
    }
  });
});
