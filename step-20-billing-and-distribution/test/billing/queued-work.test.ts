import { describe, expect, it } from "vitest";
import { decideQueuedWork } from "../../src/billing/queued-work";
import { freePlan } from "../../src/billing/store";
import type { UsageSnapshot } from "../../src/billing/usage";

function snapshot(overrides: Partial<UsageSnapshot> = {}): UsageSnapshot {
  return { month: "2026-12", used: 10, limit: 50, remaining: 40, ...overrides };
}

describe("the run-time check for queued work", () => {
  it("lets work continue on an active plan under the limit", () => {
    expect(decideQueuedWork({ ...freePlan("org-a"), status: "active" }, snapshot())).toEqual({
      ok: true,
    });
  });

  it("stops work when the subscription was cancelled while it was queued", () => {
    const decision = decideQueuedWork(
      { ...freePlan("org-a"), status: "canceled" },
      snapshot(),
    );
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toMatch(/cancelled/i);
  });

  it("stops work when the month's allowance is already spent", () => {
    const decision = decideQueuedWork(
      { ...freePlan("org-a"), status: "active" },
      snapshot({ used: 50, remaining: 0 }),
    );
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toMatch(/allowance/i);
  });
});
