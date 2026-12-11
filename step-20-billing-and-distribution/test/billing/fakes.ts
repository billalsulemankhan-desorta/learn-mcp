import type { BillingContext } from "../../src/billing/context";
import type { CheckoutSessionParams, StripeClient } from "../../src/billing/stripe";
import type { McpServer } from "@modelcontextprotocol/server";
import {
  freePlan,
  type ApplyResult,
  type CheckoutEventInput,
  type CheckoutRecord,
  type CompanyPlan,
  type PlanStore,
  type SubscriptionEventInput,
} from "../../src/billing/store";
import type { CompanyUsageStub } from "../../src/billing/usage-client";
import type { TakeSnapshot, UsageSnapshot } from "../../src/billing/usage";
import type { TenantContext } from "../../src/tenant";

/**
 * In-memory versions of the three billing dependencies, so the billing logic
 * is tested without Stripe keys, without a network and without Postgres.
 * They implement the same rules as the Neon store and the Durable Object.
 */

export class MemoryPlanStore implements PlanStore {
  plans = new Map<string, CompanyPlan>();
  checkouts: CheckoutRecord[] = [];
  /** event key -> what happened, so a test can see a duplicate was seen. */
  events = new Map<string, { orgId: string; applied: boolean; reason?: string }>();

  async getPlan(orgId: string): Promise<CompanyPlan> {
    return this.plans.get(orgId) ?? freePlan(orgId);
  }

  async recordCheckout(record: Omit<CheckoutRecord, "createdAt">): Promise<void> {
    this.checkouts.push({ ...record, createdAt: new Date().toISOString() });
  }

  async latestCheckout(orgId: string, planId: string, maxAgeMs: number) {
    const cutoff = Date.now() - maxAgeMs;
    return (
      [...this.checkouts]
        .reverse()
        .find(
          (entry) =>
            entry.orgId === orgId &&
            entry.planId === planId &&
            Date.parse(entry.createdAt) > cutoff,
        ) ?? null
    );
  }

  async companyForCheckoutSession(sessionId: string): Promise<string | null> {
    return this.checkouts.find((entry) => entry.sessionId === sessionId)?.orgId ?? null;
  }

  async companyForSubscription(subscriptionId: string): Promise<string | null> {
    for (const plan of this.plans.values()) {
      if (plan.stripeSubscriptionId === subscriptionId) return plan.orgId;
    }
    return null;
  }

  async applyCheckout(input: CheckoutEventInput): Promise<ApplyResult> {
    const key = `${input.orgId}:${input.event.eventId}`;
    if (this.events.has(key)) return "duplicate";
    const entry = { orgId: input.orgId, applied: false, reason: undefined as string | undefined };
    this.events.set(key, entry);

    const checkout = this.checkouts.find(
      (record) => record.orgId === input.orgId && record.sessionId === input.sessionId,
    );
    if (!checkout) {
      entry.reason = "unknown checkout session";
      return "unknown";
    }

    const plan = await this.getPlan(input.orgId);
    const changedAt = plan.planChangedAt ? Date.parse(plan.planChangedAt) : 0;
    const eventAt = input.event.eventCreated * 1000;
    if (eventAt < changedAt) {
      entry.reason = "older than the applied plan change";
      return "stale";
    }

    this.plans.set(input.orgId, {
      ...plan,
      planId: checkout.planId,
      status: "active",
      stripeCustomerId: input.customerId ?? plan.stripeCustomerId,
      stripeSubscriptionId: input.subscriptionId ?? plan.stripeSubscriptionId,
      planChangedAt: new Date(eventAt).toISOString(),
    });
    entry.applied = true;
    return "applied";
  }

  async applySubscription(input: SubscriptionEventInput): Promise<ApplyResult> {
    const key = `${input.orgId}:${input.event.eventId}`;
    if (this.events.has(key)) return "duplicate";
    const entry = { orgId: input.orgId, applied: false, reason: undefined as string | undefined };
    this.events.set(key, entry);

    const plan = this.plans.get(input.orgId);
    if (!plan) {
      entry.reason = "no plan row for this company yet";
      return "unknown";
    }

    const changedAt = plan.planChangedAt ? Date.parse(plan.planChangedAt) : 0;
    const eventAt = input.event.eventCreated * 1000;
    if (eventAt < changedAt) {
      entry.reason = "older than the applied plan change";
      return "stale";
    }

    this.plans.set(input.orgId, {
      ...plan,
      planId: ["canceled", "unpaid", "incomplete_expired"].includes(input.status)
        ? "free"
        : plan.planId,
      status: input.status,
      stripeCustomerId: input.customerId ?? plan.stripeCustomerId,
      currentPeriodEnd: input.currentPeriodEnd
        ? new Date(input.currentPeriodEnd * 1000).toISOString()
        : plan.currentPeriodEnd,
      planChangedAt: new Date(eventAt).toISOString(),
    });
    entry.applied = true;
    return "applied";
  }
}

export class MemoryUsage implements CompanyUsageStub {
  private used = new Map<string, number>();

  async take(month: string, cost: number, limit: number): Promise<TakeSnapshot> {
    const current = this.used.get(month) ?? 0;
    if (current + cost > limit) {
      return {
        month,
        used: current,
        limit,
        remaining: Math.max(0, limit - current),
        accepted: false,
      };
    }
    const next = current + cost;
    this.used.set(month, next);
    return { month, used: next, limit, remaining: Math.max(0, limit - next), accepted: true };
  }

  async refund(month: string, cost: number): Promise<void> {
    this.used.set(month, Math.max(0, (this.used.get(month) ?? 0) - cost));
  }

  async snapshot(month: string, limit: number): Promise<UsageSnapshot> {
    const used = this.used.get(month) ?? 0;
    return { month, used, limit, remaining: Math.max(0, limit - used) };
  }
}

export class FakeStripe implements StripeClient {
  calls: CheckoutSessionParams[] = [];
  private nextId = 1;

  async createCheckoutSession(params: CheckoutSessionParams) {
    this.calls.push(params);
    const id = this.nextId++;
    return { id: `cs_test_${id}`, url: `https://checkout.stripe.test/${id}` };
  }
}

export interface FakeBilling {
  billing: BillingContext;
  store: MemoryPlanStore;
  usage: MemoryUsage;
  stripe: FakeStripe;
}

export function fakeBilling(
  tenant: TenantContext,
  options: { plan?: Partial<CompanyPlan>; upgradeLinks?: boolean } = {},
): FakeBilling {
  const store = new MemoryPlanStore();
  if (options.plan) {
    store.plans.set(tenant.orgId, { ...freePlan(tenant.orgId), ...options.plan });
  }
  const usage = new MemoryUsage();
  const stripe = new FakeStripe();
  return {
    billing: {
      tenant,
      db: { databaseUrl: "postgresql://unused", orgId: tenant.orgId },
      store,
      usage,
      stripe,
      prices: { pro: "price_pro_test", team: "price_team_test" },
      baseUrl: "https://mcp.example.test",
      upgradeLinks: options.upgradeLinks ?? true,
      now: () => new Date("2026-12-09T12:00:00Z"),
    },
    store,
    usage,
    stripe,
  };
}

/** One registered tool, captured from a stand-in McpServer. */
export interface CapturedTool {
  config: {
    title?: string;
    description?: string;
    inputSchema?: unknown;
    outputSchema?: unknown;
    annotations?: Record<string, unknown>;
    _meta?: unknown;
  };
  handler: (input: unknown, ctx: unknown) => Promise<unknown>;
}

/** Registers tools against a fake server and keeps their handlers. */
export function captureTools(register: (server: McpServer) => void): Map<string, CapturedTool> {
  const tools = new Map<string, CapturedTool>();
  const server = {
    registerTool(name: string, config: CapturedTool["config"], handler: CapturedTool["handler"]) {
      tools.set(name, { config, handler });
    },
  } as unknown as McpServer;
  register(server);
  return tools;
}

/** The part of the MCP request context the tools here read. */
export function fakeToolContext(
  overrides: { requestState?: unknown; inputResponses?: unknown } = {},
): unknown {
  return {
    mcpReq: {
      requestState: () => overrides.requestState,
      inputResponses: overrides.inputResponses,
    },
  };
}
