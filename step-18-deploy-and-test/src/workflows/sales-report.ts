import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { D1Database } from "@cloudflare/workers-types";
import { resolveConnectionString, type DataEnv } from "../db/pg";
import { decidePublish, summarizeYear, updateReport } from "../reports/reports";
import { withSpan } from "../observability";
import type { TenantEnvelope } from "../tenant";
import { REPORT_APPROVAL_EVENT } from "./events";

export interface SalesReportParams extends TenantEnvelope {
  year: number;
}

export interface ReportWorkflowEnv extends DataEnv {
  learn_mcp_step_18_auth: D1Database;
}

/**
 * A durable year-end report job:
 *   1. mark it running
 *   2. read and summarize a year of orders (retried on failure)
 *   3. save the summary and wait for a manager's approval event
 *   4. re-check authority, then publish or refuse
 *
 * Every step's result is saved, so a crash or redeploy resumes the run instead
 * of starting over. Each step is idempotent: it writes the same row state again.
 */
export class SalesReportWorkflow extends WorkflowEntrypoint<ReportWorkflowEnv, SalesReportParams> {
  async run(event: WorkflowEvent<SalesReportParams>, step: WorkflowStep) {
    const { orgId, userId, year } = event.payload;
    const reportId = event.instanceId;
    const db = { databaseUrl: resolveConnectionString(this.env), orgId };

    await step.do("mark running", async () => {
      await updateReport(db, reportId, { status: "running" });
      return { status: "running" };
    });

    // Only the aggregated summary leaves this step: the result is saved.
    const summary = await step.do(
      "read and summarize orders",
      { retries: { limit: 3, delay: "5 seconds" } },
      async () => summarizeYear(db, year),
    );

    await step.do("save summary", async () => {
      await updateReport(db, reportId, { status: "awaiting_approval", summary });
      return { saved: true };
    });

    // The instance uses no CPU while it waits; it is woken by the event.
    let approverId: string | undefined;
    try {
      const approval = await step.waitForEvent("wait for approval", {
        type: REPORT_APPROVAL_EVENT,
        timeout: "24 hours",
      });
      approverId = (approval.payload as { approverId?: string } | undefined)?.approverId;
    } catch {
      await step.do("mark approval timeout", async () => {
        await updateReport(db, reportId, {
          status: "refused",
          reason: "No approval arrived within 24 hours.",
        });
        return { refused: true };
      });
      return { published: false };
    }

    return await step.do("publish", async () => {
      // Authority at run time: the approver may have been demoted, and the
      // starter removed, since the event was queued.
      const decision = await withSpan(
        "workflow.publish_check",
        { "workflow.name": "sales-report", "tenant.org_id": orgId },
        () => decidePublish(this.env.learn_mcp_step_18_auth, orgId, approverId, userId),
      );
      if (!decision.ok) {
        await updateReport(db, reportId, { status: "refused", reason: decision.reason });
        return { published: false, reason: decision.reason };
      }
      await updateReport(db, reportId, { status: "published" });
      return { published: true };
    });
  }
}

