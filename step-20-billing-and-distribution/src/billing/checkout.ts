import type { TenantContext } from "../tenant";
import type { PaidPlanId } from "./plans";
import type { PlanStore } from "./store";
import type { StripeClient } from "./stripe";

/** Reuse a Checkout session for an hour; Stripe expires sessions after 24. */
export const CHECKOUT_REUSE_MS = 60 * 60 * 1000;

export interface CheckoutDeps {
  store: PlanStore;
  stripe: StripeClient;
  tenant: Pick<TenantContext, "orgId" | "userId">;
  baseUrl: string;
  now?: () => Date;
}

/**
 * One Checkout session per company and plan (reused for an hour).
 *
 * The session is created on the server for the signed-in company and its id is
 * stored against that company before the URL is returned. That stored record -
 * not metadata, not anything the client sends - is what the webhook later uses
 * to decide whose plan changes.
 */
export async function ensureCheckoutSession(
  deps: CheckoutDeps,
  planId: PaidPlanId,
  priceId: string,
): Promise<{ sessionId: string; url: string; reused: boolean }> {
  const cached = await deps.store.latestCheckout(deps.tenant.orgId, planId, CHECKOUT_REUSE_MS);
  if (cached) return { sessionId: cached.sessionId, url: cached.url, reused: true };

  const session = await deps.stripe.createCheckoutSession({
    orgId: deps.tenant.orgId,
    planId,
    priceId,
    successUrl: `${deps.baseUrl}/billing/complete?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${deps.baseUrl}/billing/cancelled`,
  });

  await deps.store.recordCheckout({
    orgId: deps.tenant.orgId,
    sessionId: session.id,
    planId,
    url: session.url,
    createdBy: deps.tenant.userId,
  });

  return { sessionId: session.id, url: session.url, reused: false };
}
