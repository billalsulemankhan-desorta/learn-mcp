import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CompanyDirectory } from "./company-directory";
import type { SettingsCache } from "./settings-cache";
import { databaseForTenant, type TenantDatabases } from "./db/router";
import { isCompanyAdmin, type TenantContext } from "./tenant";
import { registerCompanySettingsResource } from "./resources/company-settings";
import { registerWidgetResources } from "./widgets/resources";
import { registerCompanyTools } from "./tools/company";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerListOrders } from "./tools/list-orders";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerCreateOrder } from "./tools/create-order";
import { registerBulkImportOrders } from "./tools/bulk-import-orders";
import { registerGetImportStatus } from "./tools/get-import-status";
import type { ImportMessage } from "./imports/imports";
import type { DbConfig } from "./db/queries";

export interface ServerConfig {
  /** Resolved once per request from the verified token and D1. */
  authCtx: TenantContext;
  db: D1Database;
  databases: TenantDatabases;
  settingsCache: SettingsCache;
  directory: CompanyDirectory;
  /** The import queue the bulk import tool produces to. */
  importQueue: Queue<ImportMessage>;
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
    name: "learn-mcp-step-12",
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

  // Read-only sales tools (fixed SQL only, scoped to org). No raw SQL from the model.
  registerDescribeSchema(server, db);
  registerAnswerBusinessQuestion(server, db);
  registerCompareDesigns(server, db);
  registerListOrders(server, db);
  registerGetSalesSummary(server, db);
  // The one write tool: validated, transactional, tenant-scoped.
  registerCreateOrder(server, db);

  // Background work: start an import and poll its status. The import itself
  // runs in the queue consumer, never inside the tool call.
  registerGetImportStatus(server, db);
  registerBulkImportOrders(server, {
    db,
    tenant: config.authCtx,
    queue: config.importQueue,
  });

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
