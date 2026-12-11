/**
 * The plan catalog: what each plan costs and what it includes.
 *
 * Limits are counted in "tool-call units", not raw calls: a cheap read is one
 * unit and an expensive job (a year-end report) is many, so the limit tracks
 * the work the server actually does and the cost it pays. The numbers are
 * deliberately small and round so you can reach a limit by hand while testing.
 */
export const PLAN_IDS = ["free", "pro", "team"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  /** Tool-call units included per calendar month (UTC). */
  monthlyUnits: number;
  /** USD cents per month; 0 for the free plan. */
  priceCents: number;
  description: string;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: "free",
    name: "Free",
    monthlyUnits: 50,
    priceCents: 0,
    description: "Try the server with a small monthly allowance.",
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthlyUnits: 1000,
    priceCents: 2900,
    description: "For one growing sales team.",
  },
  team: {
    id: "team",
    name: "Team",
    monthlyUnits: 5000,
    priceCents: 9900,
    description: "For a whole company with many users.",
  },
};

/** The plans a company can buy. The free plan is the default, not a purchase. */
export const PAID_PLAN_IDS = ["pro", "team"] as const;
export type PaidPlanId = (typeof PAID_PLAN_IDS)[number];

export function isPlanId(value: string): value is PlanId {
  return (PLAN_IDS as readonly string[]).includes(value);
}

/** An unknown or missing plan id is treated as free, never as a paid plan. */
export function planFor(id: string | null | undefined): Plan {
  return PLANS[isPlanId(id ?? "") ? (id as PlanId) : "free"];
}

export function planLimit(id: string | null | undefined): number {
  return planFor(id).monthlyUnits;
}

/** The next plan to offer, or null on the highest one. */
export function nextPlan(id: PlanId): PaidPlanId | null {
  if (id === "free") return "pro";
  if (id === "pro") return "team";
  return null;
}

/**
 * What one call costs, in units. A tool that is not listed costs 1.
 * Expensive work is priced higher so a busy company reaches its limit
 * proportionally to the load it puts on the server.
 */
export const TOOL_COSTS: Record<string, number> = {
  get_sales_dashboard: 2,
  create_order: 2,
  add_policy_document: 5,
  bulk_import_orders: 10,
  start_sales_report: 25,
};

export function toolCost(name: string): number {
  return TOOL_COSTS[name] ?? 1;
}

/**
 * Billing tools are never metered: a company at its limit must still be able
 * to see its plan and upgrade. Every other tool is checked.
 */
export const UNMETERED_TOOLS: ReadonlySet<string> = new Set(["get_my_plan", "upgrade_plan"]);

/**
 * A call that uses at least this share of the month's limit is confirmed
 * first, with a form that states the cost. A year-end report on the free
 * plan is 50%, but on the team plan 0.5%: only the first needs a pause.
 */
export const CONFIRM_COST_SHARE = 0.1;

export function costShare(cost: number, limit: number): number {
  return limit > 0 ? cost / limit : 1;
}

export function needsCostConfirmation(cost: number, limit: number): boolean {
  return costShare(cost, limit) >= CONFIRM_COST_SHARE;
}

/**
 * The billing month is UTC, so every company (and the webhook, which runs
 * with no tenant) agrees on exactly when the counter rolls over.
 */
export function usageMonth(now: Date): string {
  return now.toISOString().slice(0, 7);
}

/** The first instant of the next month, UTC, for "resets on ..." messages. */
export function monthResetsAt(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

/**
 * Subscription states that should fall back to the free allowance even if
 * the stored plan id still says pro: a customer who stopped paying gets the
 * free limits immediately, not after someone remembers to downgrade them.
 */
export const INACTIVE_SUBSCRIPTION_STATUSES = ["canceled", "unpaid", "incomplete_expired"] as const;

export function effectiveLimit(plan: { planId: PlanId; status: string }): number {
  return (INACTIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(plan.status)
    ? PLANS.free.monthlyUnits
    : planLimit(plan.planId);
}
