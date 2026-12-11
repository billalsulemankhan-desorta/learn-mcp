import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import type { CompanyDirectory } from "./company-directory";
import type { SettingsCache } from "./settings-cache";
import { databaseForTenant, type TenantDatabases } from "./db/router";
import { isCompanyAdmin, type TenantContext } from "./tenant";
import { readSettings } from "./company-settings";
import { registerCompanySettingsResource } from "./resources/company-settings";
import { registerWidgetResources } from "./widgets/resources";
import { registerCompanyTools } from "./tools/company";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerListOrders } from "./tools/list-orders";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerCreateOrder } from "./tools/create-order";
import { registerSearchSalesPolicy } from "./tools/search-sales-policy";
import { registerFindProducts } from "./tools/find-products";
import { registerAddPolicyDocument } from "./tools/add-policy-document";
import { createTenantSkillSource, SKILLS_BASE_URI } from "./skills/tenant-skills";
import type { EmbeddingEnv } from "./embeddings";
import type { DbConfig } from "./db/queries";

export interface ServerConfig {
  /** Resolved once per request from the verified token and D1. */
  authCtx: TenantContext;
  db: D1Database;
  databases: TenantDatabases;
  settingsCache: SettingsCache;
  directory: CompanyDirectory;
  /** AI binding (or EMBEDDER=test) for pgvector search tools. */
  embeddingEnv: EmbeddingEnv;
}

const memberSchema = z.object({
  userId: z.string(),
  role: z.string(),
  name: z.string(),
  email: z.string(),
});

const memberOutput = z.object({
  organizationId: z.string(),
  members: z.array(memberSchema),
});

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-10",
    version: "1.0.0",
  });

  // The tenant router is the only place that decides which database this
  // request uses. Tool code just gets a connection string and an org id.
  const database = databaseForTenant(config.authCtx, config.databases);
  // One line per request so you can confirm which database a company reached.
  // It carries no rows and no connection string.
  console.log(
    `[db] tenant=${config.authCtx.orgId} tier=${config.authCtx.tier} binding=${database.binding}`,
  );
  const db: DbConfig = {
    databaseUrl: database.connectionString,
    orgId: config.authCtx.orgId,
  };

  // Skills over MCP: the shared skill plus this company's own playbook skill.
  // The source closes over the tenant context, so no URI or tool argument can
  // pick another company, and caller-dependent results are cached privately.
  const skills = new SkillsExtension({
    source: createTenantSkillSource(config.authCtx, async () => {
      const { settings } = await readSettings({
        tenant: config.authCtx,
        salesDb: db,
        settingsCache: config.settingsCache,
      });
      return {
        salesTarget: settings.sales_target,
        productTerms: settings.product_terms,
        signoffSteps: settings.signoff_steps,
      };
    }),
    baseUri: SKILLS_BASE_URI,
    cacheHint: { cacheScope: "private" },
  });
  skills.attach(server);

  // Read-only sales tools (fixed SQL only, scoped to org). No raw SQL from the model.
  registerDescribeSchema(server, db);
  registerAnswerBusinessQuestion(server, db);
  registerCompareDesigns(server, db);
  registerListOrders(server, db);
  registerGetSalesSummary(server, db);
  // The one write tool: validated, transactional, tenant-scoped.
  registerCreateOrder(server, db);

  // pgvector tools: policy search, product search and policy ingestion.
  // They are registered here so the deployed server actually exposes them.
  registerSearchSalesPolicy(server, db, config.embeddingEnv);
  registerFindProducts(server, db, config.embeddingEnv);
  registerAddPolicyDocument(server, db, config.embeddingEnv, config.authCtx);

  // Company settings, members and switching (all tenant-scoped).
  registerCompanyTools(server, {
    tenant: config.authCtx,
    directory: config.directory,
    salesDb: db,
    settingsCache: config.settingsCache,
  });

  // company://settings resolves through the tenant context, never a URI argument.
  registerCompanySettingsResource(server, {
    tenant: config.authCtx,
    salesDb: db,
    settingsCache: config.settingsCache,
  });

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "Lists the people in the signed-in user's company. Admin-only: members receive a clear 403-style error.",
      inputSchema: z.object({}),
      outputSchema: memberOutput,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      if (!isCompanyAdmin(config.authCtx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): list_company_members requires the admin role. Your role in this company is "${config.authCtx.role}".`,
            },
          ],
        };
      }

      const result = await config.db
        .prepare(
          `SELECT member.userId AS userId, member.role AS role, user.name AS name, user.email AS email
           FROM member
           JOIN user ON user.id = member.userId
           WHERE member.organizationId = ?
           ORDER BY user.name, user.email`,
        )
        .bind(config.authCtx.orgId)
        .all<z.infer<typeof memberSchema>>();

      const members = result.results ?? [];
      return {
        content: [
          {
            type: "text",
            text: `Company ${config.authCtx.orgId} has ${members.length} member(s).`,
          },
        ],
        structuredContent: {
          organizationId: config.authCtx.orgId,
          members,
        },
      };
    },
  );

  return server;
}
