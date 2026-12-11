import { resolveConnectionString, type DataEnv } from "../db/pg";
import { effectiveLimit, usageMonth } from "./plans";
import type { CompanyPlan } from "./store";
import { createNeonPlanStore } from "./store";
import type { UsageSnapshot } from "./usage";
import { getCompanyUsage, type CompanyUsageEnv } from "./usage-client";

/**
 * The run-time check for work that was queued earlier (an import batch, a
 * report Workflow step). Background work can run long after the request that
 * started it, so it re-reads the plan right before acting instead of trusting
 * the plan it had when it was queued.
 */
export interface QueuedWorkEnv extends DataEnv, CompanyUsageEnv {}

export type QueuedWorkCheck = { ok: true } | { ok: false; reason: string };

/** Pure, so the cancellation rule is tested without a database. */
export function decideQueuedWork(plan: CompanyPlan, snapshot: UsageSnapshot): QueuedWorkCheck {
  if (plan.status === "canceled") {
    return {
      ok: false,
      reason: "The company's subscription was cancelled after this work was queued.",
    };
  }
  if (snapshot.used >= snapshot.limit) {
    return {
      ok: false,
      reason: `The company has used its whole monthly allowance (${snapshot.used} of ${snapshot.limit} units).`,
    };
  }
  return { ok: true };
}

/**
 * Reads the plan and the company's counter, then decides. It deliberately
 * lets a database error throw: the caller is a Queue consumer or a Workflow
 * step, which retries, so a transient failure never refuses real work.
 */
export async function checkQueuedWork(
  env: QueuedWorkEnv,
  orgId: string,
  now: Date = new Date(),
): Promise<QueuedWorkCheck> {
  const store = createNeonPlanStore(resolveConnectionString(env));
  const plan = await store.getPlan(orgId);
  const snapshot = await getCompanyUsage(env, orgId).snapshot(usageMonth(now), effectiveLimit(plan));
  return decideQueuedWork(plan, snapshot);
}
