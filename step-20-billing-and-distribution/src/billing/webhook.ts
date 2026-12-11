import { z } from "zod";
import type { ApplyResult, EventRecord, PlanStore } from "./store";
import type { SignatureCheck } from "./stripe";

/**
 * Stripe webhooks: the only way a payment changes a plan.
 *
 * The handler has no signed-in user, so it may not trust anything the browser
 * could have chosen. It finds the company from a Checkout session id (or a
 * subscription id) that this server itself stored in Neon, verifies the
 * signature over the raw body, processes each event id once, and ignores an
 * event older than the plan change already applied.
 */
const stripeEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  created: z.number().int().nonnegative(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

export type StripeEvent = z.infer<typeof stripeEventSchema>;

export type WebhookAction =
  | {
      kind: "checkout";
      sessionId: string;
      customerId: string | null;
      subscriptionId: string | null;
    }
  | {
      kind: "subscription";
      subscriptionId: string;
      status: string;
      customerId: string | null;
      currentPeriodEnd: number | null;
    }
  | { kind: "ignore"; reason: string };

function stringField(object: Record<string, unknown>, key: string): string | null {
  const value = object[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberField(object: Record<string, unknown>, key: string): number | null {
  const value = object[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * What one verified event asks for. Only ids and statuses are read from the
 * event: `metadata`, `client_reference_id` and anything else a client could
 * have set are ignored on purpose.
 */
export function decideStripeEvent(event: StripeEvent): WebhookAction {
  const object = event.data.object;

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const sessionId = stringField(object, "id");
    if (!sessionId) return { kind: "ignore", reason: "A Checkout event carried no session id." };
    return {
      kind: "checkout",
      sessionId,
      customerId: stringField(object, "customer"),
      subscriptionId: stringField(object, "subscription"),
    };
  }

  if (event.type.startsWith("customer.subscription.")) {
    const subscriptionId = stringField(object, "id");
    if (!subscriptionId) {
      return { kind: "ignore", reason: "A subscription event carried no subscription id." };
    }
    return {
      kind: "subscription",
      subscriptionId,
      status: stringField(object, "status") ?? "unknown",
      customerId: stringField(object, "customer"),
      currentPeriodEnd: numberField(object, "current_period_end"),
    };
  }

  return { kind: "ignore", reason: `Event type "${event.type}" does not change a plan.` };
}

export interface WebhookOutcome {
  status: number;
  body: { received: boolean; applied: boolean; reason?: string };
}

export interface WebhookDeps {
  store: PlanStore;
  /** Injected so a test can sign a body instead of calling Stripe. */
  verify: (payload: string, header: string | null) => Promise<SignatureCheck>;
}

function outcome(status: number, received: boolean, applied: boolean, reason?: string): WebhookOutcome {
  return { status, body: { received, applied, ...(reason ? { reason } : {}) } };
}

export async function handleStripeWebhook(
  deps: WebhookDeps,
  rawBody: string,
  signatureHeader: string | null,
): Promise<WebhookOutcome> {
  const verified = await deps.verify(rawBody, signatureHeader);
  if (!verified.ok) return outcome(400, false, false, verified.reason);

  let event: StripeEvent;
  try {
    event = stripeEventSchema.parse(JSON.parse(rawBody));
  } catch {
    return outcome(400, false, false, "The body is not a Stripe event.");
  }

  const action = decideStripeEvent(event);
  if (action.kind === "ignore") return outcome(200, true, false, action.reason);

  // Before the tenant is known: one narrow lookup that returns only a company.
  const orgId =
    action.kind === "checkout"
      ? await deps.store.companyForCheckoutSession(action.sessionId)
      : await deps.store.companyForSubscription(action.subscriptionId);
  if (!orgId) {
    return outcome(200, true, false, "No company matches this Checkout session or subscription.");
  }

  const record: EventRecord = {
    eventId: event.id,
    eventType: event.type,
    eventCreated: event.created,
  };
  const result: ApplyResult =
    action.kind === "checkout"
      ? await deps.store.applyCheckout({
          orgId,
          sessionId: action.sessionId,
          customerId: action.customerId,
          subscriptionId: action.subscriptionId,
          event: record,
        })
      : await deps.store.applySubscription({
          orgId,
          subscriptionId: action.subscriptionId,
          status: action.status,
          customerId: action.customerId,
          currentPeriodEnd: action.currentPeriodEnd,
          event: record,
        });

  // Duplicate, stale and unknown events are acknowledged: retrying them cannot
  // change anything, so Stripe should stop sending them.
  return outcome(200, true, result === "applied", result === "applied" ? undefined : result);
}
