import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import { Client as McpClient } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../../src/server";
import type { CompanyDirectory, CompanySummary } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { fakeBilling } from "../billing/fakes";

/**
 * Calls the server over MCP as two different users and proves each answer is
 * scoped to the caller. It needs no database: list_my_companies reads the
 * company directory (D1 in production), which is faked here per user.
 */
const companiesByUser: Record<string, CompanySummary[]> = {
  "user-a": [{ id: "org-a", name: "Alpha Traders", slug: "alpha", role: "admin" }],
  "user-b": [{ id: "org-b", name: "Bravo Foods", slug: "bravo", role: "member" }],
};

const directory = {
  async listCompanies(userId: string) {
    return companiesByUser[userId] ?? [];
  },
} as unknown as CompanyDirectory;

const settingsCache: SettingsCache = {
  get: async () => null,
  put: async () => {},
  delete: async () => {},
};

function tenantFor(userId: string, orgId: string, role: string): TenantContext {
  return {
    orgId,
    userId,
    role,
    tier: "shared",
    databaseBinding: "HYPERDRIVE",
    requestId: `req-${userId}`,
  };
}

async function connectAs(tenant: TenantContext): Promise<McpClient> {
  const server = createServer({
    authCtx: tenant,
    // Never queried by list_my_companies.
    db: {} as D1Database,
    // The audit wrapper opens this only to record the call; port 1 refuses at
    // once, so the test does not wait on a network timeout (the failure is
    // caught and logged, by design).
    databases: { HYPERDRIVE: { connectionString: "postgresql://unused:unused@127.0.0.1:1/unused" } },
    settingsCache,
    directory,
    userState: {} as never,
    embeddingEnv: { EMBEDDER: "test" },
    importQueue: { send: async () => ({}) } as never,
    salesReportWorkflow: {} as never,
    billing: fakeBilling(tenant).billing,
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new McpClient({ name: "two-users-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

describe("two users over MCP", () => {
  it("each user sees only their own companies", async () => {
    const alice = await connectAs(tenantFor("user-a", "org-a", "admin"));
    const bob = await connectAs(tenantFor("user-b", "org-b", "member"));

    try {
      const aliceResult = await alice.callTool({ name: "list_my_companies", arguments: {} });
      const bobResult = await bob.callTool({ name: "list_my_companies", arguments: {} });

      const aliceData = aliceResult.structuredContent as {
        currentCompanyId: string;
        companies: CompanySummary[];
      };
      const bobData = bobResult.structuredContent as {
        currentCompanyId: string;
        companies: CompanySummary[];
      };

      expect(aliceData.currentCompanyId).toBe("org-a");
      expect(aliceData.companies.map((company) => company.id)).toEqual(["org-a"]);

      expect(bobData.currentCompanyId).toBe("org-b");
      expect(bobData.companies.map((company) => company.id)).toEqual(["org-b"]);

      // The whole payload, not just the ids: no marker from the other user.
      expect(JSON.stringify(aliceResult)).not.toContain("Bravo Foods");
      expect(JSON.stringify(bobResult)).not.toContain("Alpha Traders");
    } finally {
      await alice.close();
      await bob.close();
    }
  });

  it("an admin-only tool still refuses a member over MCP", async () => {
    const bob = await connectAs(tenantFor("user-b", "org-b", "member"));
    try {
      const result = await bob.callTool({
        name: "invite_member",
        arguments: { email: "new@example.com" },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain("Forbidden (403)");
    } finally {
      await bob.close();
    }
  });
});
