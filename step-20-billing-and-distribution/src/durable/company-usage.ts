import { DurableObject } from "cloudflare:workers";
import {
  refundUsage,
  takeUsage,
  usageSnapshot,
  type MonthUsage,
  type TakeSnapshot,
  type UsageSnapshot,
} from "../billing/usage";

const USAGE_KEY = "usage";

/**
 * One object per company, named org:<orgId> (never from tool input).
 *
 * All requests for that name reach this one instance, so the counter is
 * strongly consistent: twenty tool calls arriving at once are counted one at
 * a time and cannot all read the same stale number. That is the whole reason
 * usage lives here and not in a cache or in the Worker's memory.
 *
 * It is a counter, not a database: the plan itself stays in Neon.
 */
export class CompanyUsage extends DurableObject {
  private async read(): Promise<MonthUsage | null> {
    return (await this.ctx.storage.get<MonthUsage>(USAGE_KEY)) ?? null;
  }

  /** Reserves units for one call; the returned snapshot says what is left. */
  async take(month: string, cost: number, limit: number): Promise<TakeSnapshot> {
    const result = takeUsage(await this.read(), month, cost, limit);
    if (result.accepted) await this.ctx.storage.put(USAGE_KEY, result.usage);
    return result.snapshot;
  }

  /** Gives back a reservation that did not become work (a paused confirmation). */
  async refund(month: string, cost: number): Promise<void> {
    const current = await this.read();
    if (!current || current.month !== month) return;
    await this.ctx.storage.put(USAGE_KEY, refundUsage(current, month, cost));
  }

  /** Reads the counter without changing it (for get_my_plan and background checks). */
  async snapshot(month: string, limit: number): Promise<UsageSnapshot> {
    return usageSnapshot(await this.read(), month, limit);
  }
}
