import { acceptedContent, inputRequired, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BillingContext } from "../billing/context";
import { costShare, effectiveLimit, needsCostConfirmation, toolCost } from "../billing/plans";
import type { DbConfig } from "../db/queries";
import { getReport, createReport } from "../reports/reports";
import {
  argsHash,
  checkConfirmation,
  type ConfirmationCodec,
  type ConfirmationPayload,
} from "../security/confirmations";
import type { SalesReportParams } from "../workflows/sales-report";
import { isCompanyAdmin, type TenantContext } from "../tenant";
import { withSpan } from "../observability";
import { SALES_REPORT_URI } from "../widgets/uris";

export interface ReportToolDeps {
  db: DbConfig;
  tenant: TenantContext;
  workflow: Workflow<SalesReportParams>;
  /** When present, a report that uses a large share of the plan is confirmed first. */
  billing?: BillingContext;
  /** Undefined when REQUEST_STATE_SECRET is not configured. */
  confirmationCodec?: ConfirmationCodec;
}

const confirmAnswerSchema = z.object({
  confirm: z.string().max(100).describe("Type the exact phrase the tool asks for."),
});

function refuse(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

const notFound = {
  isError: true as const,
  content: [
    {
      type: "text" as const,
      text: "No report with that id in your company. Check the id from start_sales_report.",
    },
  ],
};

export function registerReportTools(server: McpServer, deps: ReportToolDeps): void {
  const { tenant } = deps;

  server.registerTool(
    "start_sales_report",
    {
      title: "Start a year-end sales report",
      description:
        "Starts a durable background Workflow that reads a year of orders, summarizes them by month, product and customer, and waits for a manager's approval before publishing. " +
        "Returns a report id at once; check it with get_report_status and approve it with approve_report.",
      inputSchema: z.object({
        year: z.number().int().min(2000).max(2100).describe("The year to report on, such as 2025."),
        previewOnly: z
          .boolean()
          .optional()
          .describe(
            "Return a summary and a sealed token instead of an elicitation (for clients without it).",
          ),
        confirmationToken: z
          .string()
          .max(1000)
          .optional()
          .describe("The sealed token from a previewOnly call."),
      }),
      outputSchema: z.object({ reportId: z.string(), year: z.number() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ year, previewOnly, confirmationToken }, ctx) => {
      // A year-end report is expensive work. When it would use a large share of
      // the month's plan, ask first with a form that states the cost. A URL
      // would be wrong here: nothing is being paid, so there is nothing to open.
      if (deps.billing) {
        const plan = await deps.billing.store.getPlan(tenant.orgId);
        const limit = effectiveLimit(plan);
        const cost = toolCost("start_sales_report");
        if (needsCostConfirmation(cost, limit)) {
          const expected: ConfirmationPayload = {
            tool: "start_sales_report",
            argsHash: await argsHash({ year }),
            word: `run ${year} report`,
          };

          let state: ConfirmationPayload | undefined;
          if (confirmationToken) {
            if (!deps.confirmationCodec) {
              return refuse("Confirmations are not configured on this server.");
            }
            try {
              state = await deps.confirmationCodec.verify(confirmationToken, ctx);
            } catch {
              return refuse(
                "That confirmation token is invalid, expired, or was issued to another user or company.",
              );
            }
          } else {
            state = ctx.mcpReq.requestState<ConfirmationPayload>();
          }

          const answer = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmAnswerSchema) as
            | { confirm: string }
            | undefined;
          if (!answer) {
            if (state) return refuse("A confirmation state came back without an answer.");
            if (!deps.confirmationCodec) {
              return refuse("Confirmations are not configured on this server.");
            }
            const sealed = await deps.confirmationCodec.mint(expected, ctx);
            const share = Math.round(costShare(cost, limit) * 100);
            const message =
              `This year-end report uses ${cost} of your ${limit} monthly tool-call units (${share}%). ` +
              `Type "${expected.word}" to continue.`;
            if (previewOnly) {
              return refuse(`${message}\n\nNo elicitation? Call again with confirmationToken: ${sealed}`);
            }
            return inputRequired({
              requestState: sealed,
              inputRequests: {
                confirm: inputRequired.elicit({
                  message,
                  requestedSchema: z.object({
                    confirm: z.string().describe(`Type "${expected.word}" to confirm.`),
                  }),
                }),
              },
            });
          }

          const check = checkConfirmation(state, expected);
          if (!check.ok) return refuse(check.reason);
          if (answer.confirm !== expected.word) {
            return refuse(`The typed text did not match "${expected.word}".`);
          }
        }
      }

      const reportId = crypto.randomUUID();
      await createReport(deps.db, { reportId, userId: tenant.userId, year });
      const instance = await withSpan(
        "workflow.start",
        {
          "workflow.name": "sales-report",
          "tenant.org_id": tenant.orgId,
          "report.year": year,
        },
        () =>
          deps.workflow.create({
            id: reportId,
            params: {
              orgId: tenant.orgId,
              userId: tenant.userId,
              requestId: tenant.requestId,
              year,
            },
          }),
      );
      return {
        content: [
          {
            type: "text",
            text: `Started report ${instance.id} for ${year}. Check it with get_report_status, then approve it with approve_report.`,
          },
        ],
        structuredContent: { reportId: instance.id, year },
      };
    },
  );

  server.registerTool(
    "get_report_status",
    {
      title: "Get a sales report's status",
      description:
        "Read-only. Shows the Workflow's current step/status, any error, and - when finished - the report's summary. Only reports of your own company are visible.",
      inputSchema: z.object({
        reportId: z.string().trim().min(1).max(100).describe("The id from start_sales_report."),
      }),
      outputSchema: z.object({
        reportId: z.string(),
        status: z.string(),
        error: z.string().nullable(),
        output: z.unknown().nullable(),
        reportStatus: z.string(),
        summary: z.unknown().nullable(),
      }),
      // The host renders the report widget with the tool result.
      _meta: { ui: { resourceUri: SALES_REPORT_URI } },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ reportId }) => {
      // RLS makes another company's report indistinguishable from a missing one.
      const report = await getReport(deps.db, reportId);
      if (!report) return notFound;

      const instance = await deps.workflow.get(reportId);
      const status = await instance.status();
      return {
        content: [
          {
            type: "text",
            text:
              `Report ${reportId}: workflow ${status.status}` +
              (status.error ? `, error: ${status.error}` : "") +
              `, report status ${report.status}` +
              (report.reason ? `, reason: ${report.reason}` : "") +
              (report.summary ? `\nSummary: ${JSON.stringify(report.summary)}` : ""),
          },
        ],
        structuredContent: {
          reportId,
          status: status.status,
          error: status.error?.message ?? null,
          output: status.output ?? null,
          reportStatus: report.status,
          summary: report.summary,
        },
      };
    },
  );

  server.registerTool(
    "approve_report",
    {
      title: "Approve a sales report",
      description:
        "Admin only. Sends the approval event to a report of your company that is waiting for one. The publish step re-checks that you are still an admin and the starter is still a member before it publishes.",
      inputSchema: z.object({
        reportId: z.string().trim().min(1).max(100).describe("The id from start_sales_report."),
      }),
      outputSchema: z.object({ reportId: z.string(), approved: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ reportId }) => {
      if (!isCompanyAdmin(tenant.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Forbidden (403): approve_report requires the admin role. Your role in this company is "${tenant.role}".`,
            },
          ],
        };
      }

      const report = await getReport(deps.db, reportId);
      if (!report) return notFound;

      const instance = await deps.workflow.get(reportId);
      await withSpan(
        "workflow.send_event",
        { "workflow.name": "sales-report", "tenant.org_id": tenant.orgId },
        () =>
          instance.sendEvent({
            type: "report.approved",
            payload: { approverId: tenant.userId },
          }),
      );

      return {
        content: [
          {
            type: "text",
            text: `Sent the approval for ${reportId}. The publish step re-checks your role before it publishes.`,
          },
        ],
        structuredContent: { reportId, approved: true },
      };
    },
  );
}
