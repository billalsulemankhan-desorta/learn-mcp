import { describe, expect, it } from "vitest";
import { refundUsage, takeUsage, usageSnapshot, type MonthUsage } from "../../src/billing/usage";

describe("monthly usage counting", () => {
  it("starts from zero for a new month", () => {
    const old: MonthUsage = { month: "2026-11", used: 40 };
    const snapshot = usageSnapshot(old, "2026-12", 50);
    expect(snapshot).toMatchObject({ month: "2026-12", used: 0, remaining: 50 });
  });

  it("reserves units while they fit", () => {
    const first = takeUsage(null, "2026-12", 25, 50);
    expect(first.accepted).toBe(true);
    expect(first.usage).toEqual({ month: "2026-12", used: 25 });
    expect(first.snapshot.remaining).toBe(25);

    const second = takeUsage(first.usage, "2026-12", 25, 50);
    expect(second.accepted).toBe(true);
    expect(second.usage.used).toBe(50);
    // The call fit, but nothing is left for the next one.
    expect(second.snapshot.remaining).toBe(0);
  });

  it("refuses a call that does not fit and changes nothing", () => {
    const current: MonthUsage = { month: "2026-12", used: 40 };
    const result = takeUsage(current, "2026-12", 25, 50);
    expect(result.accepted).toBe(false);
    expect(result.usage).toBe(current);
    expect(result.snapshot.used).toBe(40);
  });

  it("cannot go past the limit when many calls are applied in order", () => {
    // The Durable Object serializes the real calls; this is the same sequence.
    let usage: MonthUsage | null = null;
    let accepted = 0;
    for (let call = 0; call < 20; call++) {
      const result = takeUsage(usage, "2026-12", 1, 5);
      if (result.accepted) accepted++;
      usage = result.usage;
    }
    expect(accepted).toBe(5);
    expect(usage).toEqual({ month: "2026-12", used: 5 });
  });

  it("refunds a reservation, only in its own month and never below zero", () => {
    const usage: MonthUsage = { month: "2026-12", used: 10 };
    expect(refundUsage(usage, "2026-12", 4)).toEqual({ month: "2026-12", used: 6 });
    expect(refundUsage(usage, "2026-12", 99)).toEqual({ month: "2026-12", used: 0 });
    // A refund for another month leaves this month alone (and resets nothing).
    expect(refundUsage(usage, "2026-11", 4)).toEqual({ month: "2026-11", used: 0 });
  });

  it("treats a zero-cost call as always allowed", () => {
    const usage: MonthUsage = { month: "2026-12", used: 50 };
    expect(takeUsage(usage, "2026-12", 0, 50).accepted).toBe(true);
  });
});
