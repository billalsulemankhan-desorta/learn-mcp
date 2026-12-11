import { describe, expect, it } from "vitest";
import {
  costShare,
  effectiveLimit,
  monthResetsAt,
  needsCostConfirmation,
  nextPlan,
  PAID_PLAN_IDS,
  planFor,
  PLAN_IDS,
  PLANS,
  toolCost,
  UNMETERED_TOOLS,
  usageMonth,
} from "../../src/billing/plans";

describe("the plan catalog", () => {
  it("offers three plans whose limits grow with the price", () => {
    expect(PLAN_IDS).toEqual(["free", "pro", "team"]);
    expect(PLANS.free.monthlyUnits).toBeLessThan(PLANS.pro.monthlyUnits);
    expect(PLANS.pro.monthlyUnits).toBeLessThan(PLANS.team.monthlyUnits);
    expect(PLANS.free.priceCents).toBe(0);
    expect(PLANS.pro.priceCents).toBeGreaterThan(0);
    expect(PLANS.team.priceCents).toBeGreaterThan(PLANS.pro.priceCents);
    expect(PAID_PLAN_IDS).toEqual(["pro", "team"]);
  });

  it("treats a missing or unknown plan as free, never as paid", () => {
    expect(planFor(undefined).id).toBe("free");
    expect(planFor("enterprise-dream").id).toBe("free");
    expect(planFor("team").id).toBe("team");
  });

  it("offers the next plan and stops at the top", () => {
    expect(nextPlan("free")).toBe("pro");
    expect(nextPlan("pro")).toBe("team");
    expect(nextPlan("team")).toBeNull();
  });

  it("prices expensive work above a cheap read", () => {
    expect(toolCost("list_orders")).toBe(1);
    expect(toolCost("start_sales_report")).toBeGreaterThan(toolCost("create_order"));
  });

  it("never meters the tools that show and sell the plan", () => {
    expect(UNMETERED_TOOLS.has("get_my_plan")).toBe(true);
    expect(UNMETERED_TOOLS.has("upgrade_plan")).toBe(true);
    expect(UNMETERED_TOOLS.has("list_orders")).toBe(false);
  });

  it("confirms a call only when it uses a large share of the plan", () => {
    // A report is 25 units: half of free, a sliver of team.
    expect(needsCostConfirmation(25, PLANS.free.monthlyUnits)).toBe(true);
    expect(needsCostConfirmation(25, PLANS.pro.monthlyUnits)).toBe(false);
    expect(costShare(25, 50)).toBeCloseTo(0.5);
  });

  it("drops to the free limit when a subscription is no longer active", () => {
    expect(effectiveLimit({ planId: "team", status: "active" })).toBe(PLANS.team.monthlyUnits);
    expect(effectiveLimit({ planId: "team", status: "canceled" })).toBe(PLANS.free.monthlyUnits);
    expect(effectiveLimit({ planId: "pro", status: "unpaid" })).toBe(PLANS.free.monthlyUnits);
    expect(effectiveLimit({ planId: "pro", status: "past_due" })).toBe(PLANS.pro.monthlyUnits);
  });

  it("uses one UTC month for the Worker and the webhook", () => {
    const at = new Date("2026-12-09T23:59:00Z");
    expect(usageMonth(at)).toBe("2026-12");
    expect(monthResetsAt(at)).toBe("2027-01-01T00:00:00.000Z");
  });
});
