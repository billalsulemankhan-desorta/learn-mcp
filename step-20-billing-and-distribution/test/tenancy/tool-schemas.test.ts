import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { registerCompanyTools } from "../../src/tools/company";
import { registerDescribeSchema } from "../../src/tools/describe-schema";
import { registerAnswerBusinessQuestion } from "../../src/tools/answer-business-question";
import { registerCompareDesigns } from "../../src/tools/compare-designs";
import { registerListOrders } from "../../src/tools/list-orders";
import { registerGetSalesSummary } from "../../src/tools/get-sales-summary";
import { registerCreateOrder } from "../../src/tools/create-order";
import { registerSearchSalesPolicy } from "../../src/tools/search-sales-policy";
import { registerFindProducts } from "../../src/tools/find-products";
import { registerAddPolicyDocument } from "../../src/tools/add-policy-document";
import { registerBillingTools } from "../../src/tools/billing";
import { registerCompanySettingsResource } from "../../src/resources/company-settings";
import { fakeBilling } from "../billing/fakes";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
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

const salesDb = { databaseUrl: "postgresql://unused", orgId: tenant.orgId };

function registerEverything() {
  const captured = captureServer();
  const { server } = captured;
  registerDescribeSchema(server, salesDb);
  registerAnswerBusinessQuestion(server, salesDb);
  registerCompareDesigns(server, salesDb);
  registerListOrders(server, salesDb);
  registerGetSalesSummary(server, salesDb);
  registerCreateOrder(server, salesDb, { tenant });
  registerSearchSalesPolicy(server, salesDb, { EMBEDDER: "test" });
  registerFindProducts(server, salesDb, { EMBEDDER: "test" });
  registerAddPolicyDocument(server, salesDb, { EMBEDDER: "test" }, tenant);
  registerCompanyTools(server, {
    tenant,
    directory,
    salesDb,
    settingsCache,
  });
  registerCompanySettingsResource(server, { tenant, salesDb, settingsCache });
  registerBillingTools(server, { billing: fakeBilling(tenant).billing });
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

  it("serves company settings at a fixed resource URI", () => {
    const { resources } = registerEverything();
    expect(resources).toHaveLength(1);
    expect(resources[0].uri).toBe("company://settings");
  });
});
