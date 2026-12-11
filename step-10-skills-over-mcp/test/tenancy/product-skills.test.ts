import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../../src/server";
import worker from "../../src/index";
import type { TenantContext } from "../../src/tenant";
import type { SettingsCache } from "../../src/settings-cache";
import { settingsCacheKey } from "../../src/settings-cache";
import type { CompanyDirectory } from "../../src/company-directory";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "member",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-1",
};

function memoryCache(entries: Record<string, string>): SettingsCache {
  const map = new Map(Object.entries(entries));
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

const cachedSettings = JSON.stringify({
  currency: "PKR",
  fiscal_year_start_month: 7,
  sales_threshold: "100000.00",
  sales_target: "500000.00",
  product_terms: "Net 30 for approved accounts only.",
  signoff_steps: "Manager approves discounts over 5%.",
});

async function connect() {
  const server = createServer({
    authCtx: tenant,
    // Tool handlers are not reached in these checks except the forbidden one,
    // which refuses before touching D1.
    db: {} as never,
    databases: { HYPERDRIVE: { connectionString: "postgresql://unused" } },
    settingsCache: memoryCache({ [settingsCacheKey(tenant)]: cachedSettings }),
    directory: {} as CompanyDirectory,
    embeddingEnv: { EMBEDDER: "test" },
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "step-10-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

describe("routes", () => {
  it("answers /health without touching a binding", async () => {
    const response = await worker.fetch(
      new Request("https://example.com/health"),
      {} as never,
      {} as never,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, step: "10" });
  });
});

describe("the deployed server's MCP surface", () => {
  it("registers the skills and policy tools it implements", async () => {
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name);
      for (const expected of [
        "search_sales_policy",
        "find_products",
        "add_policy_document",
        "update_company_playbook",
        "get_sales_summary",
        "create_order",
      ]) {
        expect(names).toContain(expected);
      }
    } finally {
      await client.close();
    }
  });

  it("serves the shared skill and the company playbook", async () => {
    const client = await connect();
    try {
      const listed = await client.request(
        { method: "skills/list", params: {} },
        z.object({
          skills: z.array(z.object({ uri: z.string(), frontmatter: z.object({ name: z.string() }) })),
        }),
      );
      expect(listed.skills.map((skill) => skill.frontmatter.name).sort()).toEqual([
        "company-playbook",
        "monthly-sales-review",
      ]);
    } finally {
      await client.close();
    }
  });

  it("refuses a member calling the admin playbook tool", async () => {
    const client = await connect();
    try {
      const result = await client.callTool({
        name: "update_company_playbook",
        arguments: { salesTarget: 10 },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toMatch(/Forbidden \(403\)/);
    } finally {
      await client.close();
    }
  });
});
