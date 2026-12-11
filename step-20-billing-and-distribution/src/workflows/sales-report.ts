import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { D1Database } from "@cloudflare/workers-types";
import { checkQueuedWork } from "../billing/queued-work";
import type { CompanyUsageNamespace } from "../billing/usage-client";
import { resolveConnectionString, type DataEnv } from "../db/pg";
import { decidePublish, summarizeYear, updateReport } from "../reports/reports";
import { withSpan } from "../observability";
import type { TenantEnvelope } from "../tenant";

export interface SalesReportParams extends TenantEnvelope {
  year: number;
}

export interface ReportWorkflowEnv extends DataEnv {
  learn_mcp_step_20_auth: D1Database;
  COMPANY_USAGE: CompanyUsageNamespace;
}

/**
 * A durable year-end report job:
 *   1. check the company's plan, then mark it running
 *   2. read and summarize a year of orders (retried on failure)
 *   3. save the summary and wait for a manager's approval event
 *   4. re-check the plan and authority, then publish or refuse
 *
 * Every step's result is saved, so a crash or redeploy resumes the run instead
 * of starting over. Each step is idempotent: it writes the same row state again.
 */
export class SalesReportWorkflow extends WorkflowEntrypoint<ReportWorkflowEnv, SalesReportParams> {
  async run(event: WorkflowEvent<SalesReportParams>, step: WorkflowStep) {
    const { orgId, userId, year } = event.payload;
    const reportId = event.instanceId;
    const db = { databaseUrl: resolveConnectionString(this.env), orgId };

    // The plan can end before the run starts: check now and stop rather than
    // finishing work on a plan the company no longer has.
    const startCheck = await step.do("check the plan", async () => {
      const check = await checkQueuedWork(this.env, orgId);
      if (!check.ok) await updateReport(db, reportId, { status: "refused", reason: check.reason });
      return check;
    });
    if (!startCheck.ok) return { published: false, reason: startCheck.reason };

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
        type: "report.approved",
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

    // The plan can also end while the run waits for approval, so check again
    // before anything is published.
    const finalCheck = await step.do("re-check the plan", async () => {
      const check = await checkQueuedWork(this.env, orgId);
      if (!check.ok) await updateReport(db, reportId, { status: "refused", reason: check.reason });
      return check;
    });
    if (!finalCheck.ok) return { published: false, reason: finalCheck.reason };

    return await step.do("publish", async () => {
      // Authority at run time: the approver may have been demoted, and the
      // starter removed, since the event was queued.
      const decision = await withSpan(
        "workflow.publish_check",
        { "workflow.name": "sales-report", "tenant.org_id": orgId },
        () => decidePublish(this.env.learn_mcp_step_20_auth, orgId, approverId, userId),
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

