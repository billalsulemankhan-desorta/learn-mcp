/**
 * Monthly usage counting, as pure functions.
 *
 * The Durable Object stores the result and a test can replay the same calls,
 * including many "at once", without a runtime. A counter is per company and
 * per UTC month: the month is part of the stored value, so a new month simply
 * starts from zero the first time it is seen.
 */
export interface MonthUsage {
  month: string;
  used: number;
}

/** A read of the counter: no claim about whether a new call would fit. */
export interface UsageSnapshot {
  month: string;
  used: number;
  limit: number;
  remaining: number;
}

/** The answer to one reservation attempt. */
export interface TakeSnapshot extends UsageSnapshot {
  /** Whether this call was accepted (it was, only if it fit). */
  accepted: boolean;
}

export function emptyUsage(month: string): MonthUsage {
  return { month, used: 0 };
}

/** The stored counter if it belongs to this month, otherwise a fresh one. */
export function usageFor(usage: MonthUsage | null | undefined, month: string): MonthUsage {
  return usage && usage.month === month ? usage : emptyUsage(month);
}

export function usageSnapshot(
  usage: MonthUsage | null | undefined,
  month: string,
  limit: number,
): UsageSnapshot {
  const current = usageFor(usage, month);
  return {
    month,
    used: current.used,
    limit,
    remaining: Math.max(0, limit - current.used),
  };
}

export interface TakeResult {
  accepted: boolean;
  /** What to store: unchanged when the call was refused. */
  usage: MonthUsage;
  snapshot: TakeSnapshot;
}

/**
 * Reserves `cost` units if they fit. Refused calls change nothing, so a
 * caller that cannot proceed never eats another call's allowance.
 */
export function takeUsage(
  usage: MonthUsage | null | undefined,
  month: string,
  cost: number,
  limit: number,
): TakeResult {
  const current = usageFor(usage, month);
  const safeCost = Math.max(0, Math.trunc(cost));
  const remaining = Math.max(0, limit - current.used);

  if (current.used + safeCost > limit) {
    return {
      accepted: false,
      usage: current,
      snapshot: { month, used: current.used, limit, remaining, accepted: false },
    };
  }

  const next: MonthUsage = { month, used: current.used + safeCost };
  return {
    accepted: true,
    usage: next,
    snapshot: {
      month,
      used: next.used,
      limit,
      remaining: Math.max(0, limit - next.used),
      accepted: true,
    },
  };
}

/**
 * Gives back a reservation that did not turn into work (for example a call
 * that stopped to ask the user for confirmation). A refund never goes below
 * zero and never touches another month's counter.
 */
export function refundUsage(
  usage: MonthUsage | null | undefined,
  month: string,
  cost: number,
): MonthUsage {
  const current = usageFor(usage, month);
  return { month, used: Math.max(0, current.used - Math.max(0, Math.trunc(cost))) };
}
