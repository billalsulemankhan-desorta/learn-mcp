import type { Client } from "pg";
import { forBillingLookup, forTenant } from "../db/tenant";
import { isPlanId, type PlanId } from "./plans";

/**
 * Where a company's plan and its Checkout records live (Neon in production).
 *
 * The interface is small on purpose: the webhook logic is tested against an
 * in-memory store, and the Neon version below is the only code that speaks SQL.
 * Every method that touches one company's rows runs inside forTenant, except
 * the two narrow lookups that run before the company is known.
 */
export interface CompanyPlan {
  orgId: string;
  planId: PlanId;
  /** none | active | trialing | past_due | canceled | unpaid | incomplete */
  status: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodEnd: string | null;
  /** When the last applied Stripe event changed this plan (out-of-order guard). */
  planChangedAt: string | null;
}

export interface CheckoutRecord {
  orgId: string;
  sessionId: string;
  planId: PlanId;
  url: string;
  createdBy: string;
  createdAt: string;
}

export interface EventRecord {
  eventId: string;
  eventType: string;
  /** Stripe's `created`, in seconds since the epoch. */
  eventCreated: number;
}

/** What happened to one webhook event: never silently "done". */
export type ApplyResult = "applied" | "duplicate" | "stale" | "unknown";

export interface CheckoutEventInput {
  orgId: string;
  sessionId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  event: EventRecord;
}

export interface SubscriptionEventInput {
  orgId: string;
  subscriptionId: string;
  status: string;
  customerId?: string | null;
  currentPeriodEnd?: number | null;
  event: EventRecord;
}

export interface PlanStore {
  getPlan(orgId: string): Promise<CompanyPlan>;
  recordCheckout(record: Omit<CheckoutRecord, "createdAt">): Promise<void>;
  latestCheckout(orgId: string, planId: PlanId, maxAgeMs: number): Promise<CheckoutRecord | null>;
  companyForCheckoutSession(sessionId: string): Promise<string | null>;
  companyForSubscription(subscriptionId: string): Promise<string | null>;
  /** One transaction: dedupe by event id, then apply if not stale. */
  applyCheckout(input: CheckoutEventInput): Promise<ApplyResult>;
  applySubscription(input: SubscriptionEventInput): Promise<ApplyResult>;
}

export function freePlan(orgId: string): CompanyPlan {
  return {
    orgId,
    planId: "free",
    status: "none",
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    currentPeriodEnd: null,
    planChangedAt: null,
  };
}

interface PlanRow {
  org_id: string;
  plan_id: string;
  subscription_status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  current_period_end: string | null;
  plan_changed_at: string | null;
}

function toPlan(row: PlanRow): CompanyPlan {
  return {
    orgId: row.org_id,
    // An unknown id (a typo, a removed plan) is treated as free, never paid.
    planId: isPlanId(row.plan_id) ? row.plan_id : "free",
    status: row.subscription_status,
    stripeCustomerId: row.stripe_customer_id,
    stripeSubscriptionId: row.stripe_subscription_id,
    currentPeriodEnd: row.current_period_end,
    planChangedAt: row.plan_changed_at,
  };
}

const PLAN_COLUMNS = `org_id, plan_id, subscription_status, stripe_customer_id,
       stripe_subscription_id, current_period_end::text AS current_period_end,
       plan_changed_at::text AS plan_changed_at`;

const GET_PLAN_SQL = `SELECT ${PLAN_COLUMNS} FROM sales.company_plans WHERE org_id = $1`;

const RECORD_CHECKOUT_SQL = `
  INSERT INTO sales.checkout_sessions (org_id, session_id, plan_id, checkout_url, created_by)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (org_id, session_id) DO NOTHING`;

const LATEST_CHECKOUT_SQL = `
  SELECT org_id, session_id, plan_id, checkout_url, created_by, created_at::text AS created_at
  FROM sales.checkout_sessions
  WHERE org_id = $1 AND plan_id = $2
    AND created_at > now() - ($3::bigint * interval '1 millisecond')
  ORDER BY created_at DESC
  LIMIT 1`;

// The two lookups below run with no tenant. Each returns only a company id:
// the webhook then enters forTenant and reads the rest under row-level security.
const COMPANY_FOR_SESSION_SQL = `
  SELECT org_id FROM sales.checkout_sessions WHERE session_id = $1 LIMIT 1`;

const COMPANY_FOR_SUBSCRIPTION_SQL = `
  SELECT org_id FROM sales.company_plans WHERE stripe_subscription_id = $1 LIMIT 1`;

const CLAIM_EVENT_SQL = `
  INSERT INTO sales.stripe_events (org_id, event_id, event_type, event_created)
  VALUES ($1, $2, $3, to_timestamp($4))
  ON CONFLICT (org_id, event_id) DO NOTHING
  RETURNING event_id`;

const FINISH_EVENT_SQL = `
  UPDATE sales.stripe_events SET applied = $3, reason = $4
  WHERE org_id = $1 AND event_id = $2`;

const CHECKOUT_PLAN_SQL = `
  SELECT plan_id FROM sales.checkout_sessions WHERE org_id = $1 AND session_id = $2`;

// The upsert only wins when the event is at least as new as the plan change
// already applied: an older event arriving late changes nothing.
const APPLY_CHECKOUT_SQL = `
  INSERT INTO sales.company_plans AS plan
    (org_id, plan_id, subscription_status, stripe_customer_id, stripe_subscription_id, plan_changed_at)
  VALUES ($1, $2, 'active', $3, $4, to_timestamp($5))
  ON CONFLICT (org_id) DO UPDATE SET
    plan_id = EXCLUDED.plan_id,
    subscription_status = 'active',
    stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, plan.stripe_customer_id),
    stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, plan.stripe_subscription_id),
    plan_changed_at = EXCLUDED.plan_changed_at,
    updated_at = now()
  WHERE plan.plan_changed_at <= EXCLUDED.plan_changed_at
  RETURNING org_id`;

const READ_PLAN_FOR_UPDATE_SQL = `
  SELECT plan_id, plan_changed_at::text AS plan_changed_at
  FROM sales.company_plans WHERE org_id = $1`;

const APPLY_SUBSCRIPTION_SQL = `
  UPDATE sales.company_plans
  SET plan_id = CASE WHEN $3 IN ('canceled', 'unpaid', 'incomplete_expired') THEN 'free' ELSE plan_id END,
      subscription_status = $3,
      stripe_customer_id = COALESCE($4, stripe_customer_id),
      current_period_end = CASE WHEN $5::bigint IS NULL THEN current_period_end ELSE to_timestamp($5) END,
      plan_changed_at = to_timestamp($6),
      updated_at = now()
  WHERE org_id = $1 AND plan_changed_at <= to_timestamp($6)
  RETURNING org_id`;

/** Records the event, or says it was already processed. */
async function claimEvent(client: Client, orgId: string, event: EventRecord): Promise<boolean> {
  const claimed = await client.query(CLAIM_EVENT_SQL, [
    orgId,
    event.eventId,
    event.eventType,
    event.eventCreated,
  ]);
  return (claimed.rowCount ?? 0) > 0;
}

function planTenant(connectionString: string, orgId: string) {
  return { connectionString, orgId };
}

/** The PlanStore used by the deployed Worker: Postgres, tenant-scoped. */
export function createNeonPlanStore(connectionString: string): PlanStore {
  return {
    async getPlan(orgId) {
      return forTenant(planTenant(connectionString, orgId), async (client) => {
        const res = await client.query<PlanRow>(GET_PLAN_SQL, [orgId]);
        return res.rows[0] ? toPlan(res.rows[0]) : freePlan(orgId);
      });
    },

    async recordCheckout(record) {
      await forTenant(planTenant(connectionString, record.orgId), async (client) => {
        await client.query(RECORD_CHECKOUT_SQL, [
          record.orgId,
          record.sessionId,
          record.planId,
          record.url,
          record.createdBy,
        ]);
      });
    },

    async latestCheckout(orgId, planId, maxAgeMs) {
      return forTenant(planTenant(connectionString, orgId), async (client) => {
        const res = await client.query<{
          org_id: string;
          session_id: string;
          plan_id: string;
          checkout_url: string;
          created_by: string;
          created_at: string;
        }>(LATEST_CHECKOUT_SQL, [orgId, planId, maxAgeMs]);
        const row = res.rows[0];
        if (!row) return null;
        return {
          orgId: row.org_id,
          sessionId: row.session_id,
          planId: isPlanId(row.plan_id) ? row.plan_id : "free",
          url: row.checkout_url,
          createdBy: row.created_by,
          createdAt: row.created_at,
        };
      });
    },

    async companyForCheckoutSession(sessionId) {
      return forBillingLookup(connectionString, { kind: "checkout", sessionId }, async (client) => {
        const res = await client.query<{ org_id: string }>(COMPANY_FOR_SESSION_SQL, [sessionId]);
        return res.rows[0]?.org_id ?? null;
      });
    },

    async companyForSubscription(subscriptionId) {
      return forBillingLookup(
        connectionString,
        { kind: "subscription", subscriptionId },
        async (client) => {
          const res = await client.query<{ org_id: string }>(COMPANY_FOR_SUBSCRIPTION_SQL, [
            subscriptionId,
          ]);
          return res.rows[0]?.org_id ?? null;
        },
      );
    },

    async applyCheckout(input) {
      return forTenant(planTenant(connectionString, input.orgId), async (client) => {
        if (!(await claimEvent(client, input.orgId, input.event))) return "duplicate";

        const checkout = await client.query<{ plan_id: string }>(CHECKOUT_PLAN_SQL, [
          input.orgId,
          input.sessionId,
        ]);
        const row = checkout.rows[0];
        if (!row) {
          await client.query(FINISH_EVENT_SQL, [
            input.orgId,
            input.event.eventId,
            false,
            "unknown checkout session",
          ]);
          return "unknown";
        }

        const applied = await client.query(APPLY_CHECKOUT_SQL, [
          input.orgId,
          isPlanId(row.plan_id) ? row.plan_id : "free",
          input.customerId ?? null,
          input.subscriptionId ?? null,
          input.event.eventCreated,
        ]);
        if ((applied.rowCount ?? 0) === 0) {
          await client.query(FINISH_EVENT_SQL, [
            input.orgId,
            input.event.eventId,
            false,
            "older than the applied plan change",
          ]);
          return "stale";
        }

        await client.query(FINISH_EVENT_SQL, [input.orgId, input.event.eventId, true, null]);
        return "applied";
      });
    },

    async applySubscription(input) {
      return forTenant(planTenant(connectionString, input.orgId), async (client) => {
        if (!(await claimEvent(client, input.orgId, input.event))) return "duplicate";

        const current = await client.query<{ plan_id: string }>(READ_PLAN_FOR_UPDATE_SQL, [
          input.orgId,
        ]);
        if (!current.rows[0]) {
          // A subscription event that arrives before its checkout: ignore it.
          // A later event will map once the checkout stored the subscription id.
          await client.query(FINISH_EVENT_SQL, [
            input.orgId,
            input.event.eventId,
            false,
            "no plan row for this company yet",
          ]);
          return "unknown";
        }

        const applied = await client.query(APPLY_SUBSCRIPTION_SQL, [
          input.orgId,
          input.subscriptionId,
          input.status,
          input.customerId ?? null,
          input.currentPeriodEnd ?? null,
          input.event.eventCreated,
        ]);
        if ((applied.rowCount ?? 0) === 0) {
          await client.query(FINISH_EVENT_SQL, [
            input.orgId,
            input.event.eventId,
            false,
            "older than the applied plan change",
          ]);
          return "stale";
        }

        await client.query(FINISH_EVENT_SQL, [input.orgId, input.event.eventId, true, null]);
        return "applied";
      });
    },
  };
}
