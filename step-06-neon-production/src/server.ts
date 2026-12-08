import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { isCompanyAdmin, type McpAuthContext } from "./mcp-auth";
import { registerDescribeSchema } from "./tools/describe-schema";
import { registerAnswerBusinessQuestion } from "./tools/answer-business-question";
import { registerCompareDesigns } from "./tools/compare-designs";
import { registerListOrders } from "./tools/list-orders";
import { registerGetSalesSummary } from "./tools/get-sales-summary";
import { registerCreateOrder } from "./tools/create-order";
import type { DbConfig } from "./db/queries";

export interface ServerConfig {
  databaseUrl: string;
  /** Resolved from the verified access token, then re-checked in D1. */
  authCtx: McpAuthContext;
  db: D1Database;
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
    name: "learn-mcp-step-06",
    version: "1.0.0",
  });

  const db: DbConfig = {
    databaseUrl: config.databaseUrl,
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

  // Inherited from step 4: an admin-only read that shows the role check.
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
