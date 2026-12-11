import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { z } from "zod";
import type { CompanyDirectory } from "./company-directory";
import { readSettings } from "./company-settings";
import type { SettingsCache } from "./settings-cache";
import type { DbConfig } from "./db/inventory";
import { isManager, type TenantContext } from "./tenant";
import { registerCompanySettingsResource } from "./resources/company-settings";
import { registerWidgetResources } from "./widgets/resources";
import { registerCompanyTools } from "./tools/company";
import { registerProductTools } from "./tools/products";
import { registerStockTools } from "./tools/stock";
import { registerSupplierTools } from "./tools/suppliers";
import { registerPurchaseOrderTools } from "./tools/purchase-orders";
import { registerDraftTools } from "./tools/draft";
import { registerImportTools } from "./tools/imports";
import { registerInventoryDashboard } from "./tools/dashboard";
import type { UserStateStub } from "./durable/user-state-client";
import { makeWriteLimitCheck } from "./durable/user-state-client";
import type { ImportMessage } from "./imports/imports";
import { installAudit } from "./security/audit";
import { createConfirmationCodec } from "./security/confirmations";
import { createTenantSkillSource } from "./skills/tenant-skills";

export interface ServerConfig {
  /** Resolved once per request from the verified token and D1. */
  authCtx: TenantContext;
  db: D1Database;
  /** The Hyperdrive connection string for the company's business data. */
  databaseUrl: string;
  settingsCache: SettingsCache;
  directory: CompanyDirectory;
  /** This user's Durable Object: the PO draft and the exact rate limit. */
  userState: UserStateStub;
  /** The import queue: import_stock_csv is its producer. */
  importQueue: Queue<ImportMessage>;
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
      name: "learn-mcp-step-21",
      version: "1.0.0",
    },
    confirmationCodec
      ? { requestState: { verify: (state, ctx) => confirmationCodec.verify(state, ctx) } }
      : undefined,
  );

  const db: DbConfig = {
    databaseUrl: config.databaseUrl,
    orgId: config.authCtx.orgId,
  };

  // Every tool call is audited (user, tool, result, duration; never arguments).
  installAudit(server, { db, tenant: config.authCtx });

  const checkWriteLimit = makeWriteLimitCheck(config.userState);

  // The catalog, the stock ledger and the supplier records.
  registerProductTools(server, { db, tenant: config.authCtx });
  registerStockTools(server, { db, tenant: config.authCtx, checkWriteLimit });
  registerSupplierTools(server, { db, tenant: config.authCtx });

  // Purchasing: list and read orders, raise one, approve, send, receive,
  // cancel (the last one confirms first).
  registerPurchaseOrderTools(server, {
    db,
    tenant: config.authCtx,
    checkWriteLimit,
    confirmationCodec,
  });

  // The per-user purchase-order draft in the Durable Object, built over
  // several messages, plus the exact write limit shared by every write tool.
  registerDraftTools(server, {
    db,
    tenant: config.authCtx,
    userState: config.userState,
    checkWriteLimit,
  });

  // Background work: the import queue and its status.
  registerImportTools(server, {
    db,
    tenant: config.authCtx,
    queue: config.importQueue,
    checkWriteLimit,
  });

  // The intent-driven KPI dashboard: one tool, many composed blocks.
  registerInventoryDashboard(server, db);

  // Company settings, members and switching (all tenant-scoped).
  registerCompanyTools(server, {
    tenant: config.authCtx,
    directory: config.directory,
    inventoryDb: db,
    settingsCache: config.settingsCache,
    checkWriteLimit,
  });

  // The widget library as ui:// resources; the tools above point at them.
  registerWidgetResources(server);

  // company://settings resolves through the tenant context, never a URI argument.
  registerCompanySettingsResource(server, {
    tenant: config.authCtx,
    inventoryDb: db,
    settingsCache: config.settingsCache,
  });

  // Skills over MCP: the shared weekly-reorder-review skill plus this
  // company's own playbook, served only to this company with a private cache
  // scope (the extension's cache hint), so no shared cache can mix companies.
  const skills = new SkillsExtension({
    source: createTenantSkillSource({ orgId: config.authCtx.orgId }, async () => {
      const { settings } = await readSettings({
        tenant: config.authCtx,
        inventoryDb: db,
        settingsCache: config.settingsCache,
      });
      return {
        currency: settings.currency,
        lowStockBufferPct: settings.low_stock_buffer_pct,
        defaultLeadTimeDays: settings.default_lead_time_days,
        reorderRules: settings.reorder_rules,
        approverRoles: settings.approver_roles,
      };
    }),
    cacheHint: { cacheScope: "private" },
  });
  skills.attach(server);

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "Lists the people in the signed-in user's company, with their Better Auth role (owner/admin are managers, member is staff). Manager-only: staff receive a clear 403-style error.",
      inputSchema: z.object({}),
      outputSchema: memberOutput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (!isManager(config.authCtx.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Forbidden (403): list_company_members requires the manager role. Your role in this company is "${config.authCtx.role}".`,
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
        structuredContent: { organizationId: config.authCtx.orgId, members },
      };
    },
  );

  return server;
}
