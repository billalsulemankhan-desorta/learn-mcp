import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CompanyDirectory } from "./company-directory";
import type { SettingsCache } from "./settings-cache";
import type { BillingContext } from "./billing/context";
import { installPlanGate } from "./billing/gate";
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
import { registerSalesDashboard } from "./tools/sales-dashboard";
import { registerCreateOrder } from "./tools/create-order";
import { registerEventTools } from "./tools/events";
import { registerSearchSalesPolicy } from "./tools/search-sales-policy";
import { registerFindProducts } from "./tools/find-products";
import { registerAddPolicyDocument } from "./tools/add-policy-document";
import { registerDraftTools } from "./tools/draft";
import { registerBulkImportOrders } from "./tools/bulk-import-orders";
import { registerGetImportStatus } from "./tools/get-import-status";
import { registerReportTools } from "./tools/reports";
import { registerBillingTools } from "./tools/billing";
import type { DbConfig } from "./db/queries";
import type { UserStateStub } from "./durable/user-state-client";
import { makeWriteLimitCheck } from "./durable/user-state-client";
import type { EventQueue } from "./events/consumer";
import type { EmbeddingEnv } from "./embeddings";
import type { ImportMessage } from "./imports/imports";
import type { SalesReportParams } from "./workflows/sales-report";
import { installAudit } from "./security/audit";
import { createConfirmationCodec } from "./security/confirmations";

export interface ServerConfig {
  /** Resolved once per request from the verified token and D1. */
  authCtx: TenantContext;
  db: D1Database;
  databases: TenantDatabases;
  settingsCache: SettingsCache;
  directory: CompanyDirectory;
  /** This user's Durable Object: drafts, rate limits, event subscriptions. */
  userState: UserStateStub;
  /** Business events go out through this queue, never inline in the tool. */
  eventQueue?: EventQueue;
  /** Workers AI (or the test embedder) for the semantic search tools. */
  embeddingEnv: EmbeddingEnv;
  /** The import queue: bulk_import_orders is its producer. */
  importQueue: Queue<ImportMessage>;
  /** Durable year-end report jobs behind start_sales_report. */
  salesReportWorkflow: Workflow<SalesReportParams>;
  /** Plans, usage limits and Stripe Checkout. Absent only in narrow tests. */
  billing: BillingContext;
  /** HMAC key for sealed confirmations (a Wrangler secret, never in code). */
  requestStateSecret?: string;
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
  // The codec is per request, bound to this company and user. The server seam
  // runs verify() before a handler on a retried call, so requestState that is
  // missing, changed, expired or from another principal never reaches us.
  const confirmationCodec = config.requestStateSecret
    ? createConfirmationCodec(config.requestStateSecret, config.authCtx)
    : undefined;

  const server = new McpServer(
    {
      name: "learn-mcp-step-20",
      version: "1.0.0",
    },
    confirmationCodec
      ? { requestState: { verify: (state, ctx) => confirmationCodec.verify(state, ctx) } }
      : undefined,
  );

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

  // Every tool call is audited (user, tool, result, duration; never arguments).
  // The plan gate is installed after the audit wrapper, so a refused call is
  // audited too: the audit wrapper stays outermost.
  installAudit(server, { db, tenant: config.authCtx });
  installPlanGate(server, config.billing);

  // Read-only sales tools (fixed SQL only, scoped to org). No raw SQL from the model.
  registerDescribeSchema(server, db);
  registerAnswerBusinessQuestion(server, db);
  registerCompareDesigns(server, db);
  registerListOrders(server, db);
  registerGetSalesSummary(server, db);
  // The intent-driven dashboard: one tool, many composed widget blocks.
  registerSalesDashboard(server, db);
  // The one write tool: validated, transactional, tenant-scoped.
  registerCreateOrder(server, db, { tenant: config.authCtx, eventQueue: config.eventQueue });

  // Business events: subscribe, poll (list_recent_events), push inbox.
  registerEventTools(server, {
    db,
    userState: config.userState,
    tenant: config.authCtx,
    confirmationCodec,
  });

  // Search by meaning: policy passages and products (same embedder for both).
  registerSearchSalesPolicy(server, db, config.embeddingEnv);
  registerFindProducts(server, db, config.embeddingEnv);
  // Admin-only write: replaces one policy document in a transaction.
  registerAddPolicyDocument(server, db, config.embeddingEnv, config.authCtx);

  // Per-user draft order, kept in this user's Durable Object, plus the
  // exact write limit shared by every write tool.
  const checkWriteLimit = makeWriteLimitCheck(config.userState);
  registerDraftTools(server, { db, userState: config.userState, checkWriteLimit });

  // Background work: the import queue and its status, and durable report jobs.
  registerBulkImportOrders(server, {
    db,
    tenant: config.authCtx,
    queue: config.importQueue,
  });
  registerGetImportStatus(server, db);
  registerReportTools(server, {
    db,
    tenant: config.authCtx,
    workflow: config.salesReportWorkflow,
    billing: config.billing,
    confirmationCodec,
  });

  // Plans, usage and the upgrade flow: the plan check itself is installed
  // above as a wrapper around every tool, not registered as a tool.
  registerBillingTools(server, { billing: config.billing, confirmationCodec });

  // Company settings, members and switching (all tenant-scoped).
  registerCompanyTools(server, {
    tenant: config.authCtx,
    directory: config.directory,
    salesDb: db,
    settingsCache: config.settingsCache,
  });

  // The three widgets as ui:// resources; the tools above point at them.
  registerWidgetResources(server);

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

