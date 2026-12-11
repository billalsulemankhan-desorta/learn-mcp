import { describe, expect, it } from "vitest";
import { decideStripeEvent, handleStripeWebhook, type StripeEvent } from "../../src/billing/webhook";
import { MemoryPlanStore } from "./fakes";

const A = "org-a";
const B = "org-b";

const verifyOk = async () => ({ ok: true as const });
const verifyBad = async () => ({ ok: false as const, reason: "The signature does not match the body." });

function eventJson(overrides: {
  id?: string;
  type?: string;
  created?: number;
  object?: Record<string, unknown>;
} = {}): string {
  return JSON.stringify({
    id: overrides.id ?? "evt_checkout_1",
    type: overrides.type ?? "checkout.session.completed",
    created: overrides.created ?? 1000,
    data: { object: overrides.object ?? {} },
  });
}

function checkoutObject(sessionId = "cs_1", metadataOrg = B): Record<string, unknown> {
  return {
    id: sessionId,
    customer: "cus_1",
    subscription: "sub_1",
    // A client could have set these; the handler must never read them.
    metadata: { org_id: metadataOrg },
    client_reference_id: metadataOrg,
  };
}

/** A store with one Checkout session recorded against company A. */
function seededStore(): MemoryPlanStore {
  const store = new MemoryPlanStore();
  store.checkouts.push({
    orgId: A,
    sessionId: "cs_1",
    planId: "pro",
    url: "https://checkout.stripe.test/1",
    createdBy: "user-a",
    createdAt: new Date().toISOString(),
  });
  return store;
}

function call(store: MemoryPlanStore, body: string) {
  return handleStripeWebhook({ store, verify: verifyOk }, body, "t=1000,v1=test");
}

describe("deciding what a Stripe event asks for", () => {
  it("reads ids and statuses only, never metadata", () => {
    const event = JSON.parse(eventJson({ object: checkoutObject("cs_9", B) })) as StripeEvent;
    const action = decideStripeEvent(event);
    expect(action).toEqual({
      kind: "checkout",
      sessionId: "cs_9",
      customerId: "cus_1",
      subscriptionId: "sub_1",
    });
    expect(JSON.stringify(action)).not.toContain(B);
  });

  it("ignores event types that do not change a plan", () => {
    const event = JSON.parse(eventJson({ type: "customer.created" })) as StripeEvent;
    expect(decideStripeEvent(event).kind).toBe("ignore");
  });
});

describe("handling a Stripe webhook", () => {
  it("refuses an unsigned request", async () => {
    const store = seededStore();
    const outcome = await handleStripeWebhook({ store, verify: verifyBad }, eventJson(), "bad");
    expect(outcome.status).toBe(400);
    expect(outcome.body).toMatchObject({ received: false, applied: false });
  });

  it("changes the company that recorded the session, even when metadata names another", async () => {
    const store = seededStore();
    const outcome = await call(store, eventJson({ object: checkoutObject("cs_1", B) }));

    expect(outcome.body).toMatchObject({ received: true, applied: true });
    expect((await store.getPlan(A)).planId).toBe("pro");
    // Company B was named in metadata and must be untouched.
    expect((await store.getPlan(B)).planId).toBe("free");
    expect((await store.getPlan(B)).status).toBe("none");
  });

  it("processes the same event only once", async () => {
    const store = seededStore();
    await call(store, eventJson({ object: checkoutObject() }));
    const afterFirst = await store.getPlan(A);

    const second = await call(store, eventJson({ object: checkoutObject() }));
    expect(second.body).toMatchObject({ received: true, applied: false, reason: "duplicate" });
    expect(await store.getPlan(A)).toEqual(afterFirst);
  });

  it("does not let an older event undo a newer one", async () => {
    const store = seededStore();
    store.checkouts.push({
      orgId: A,
      sessionId: "cs_2",
      planId: "team",
      url: "https://checkout.stripe.test/2",
      createdBy: "user-a",
      createdAt: new Date().toISOString(),
    });

    const newer = await call(
      store,
      eventJson({ id: "evt_new", created: 2000, object: checkoutObject("cs_2") }),
    );
    expect(newer.body.applied).toBe(true);
    expect((await store.getPlan(A)).planId).toBe("team");

    // The older event arrives late with a different id: acknowledged, not applied.
    const older = await call(
      store,
      eventJson({ id: "evt_old", created: 1000, object: checkoutObject("cs_1") }),
    );
    expect(older.body).toMatchObject({ applied: false, reason: "stale" });
    expect((await store.getPlan(A)).planId).toBe("team");
  });

  it("downgrades to free when the subscription is cancelled", async () => {
    const store = seededStore();
    await call(store, eventJson({ object: checkoutObject() }));

    const outcome = await call(
      store,
      eventJson({
        id: "evt_cancel",
        type: "customer.subscription.deleted",
        created: 3000,
        object: { id: "sub_1", status: "canceled", customer: "cus_1" },
      }),
    );
    expect(outcome.body.applied).toBe(true);
    const plan = await store.getPlan(A);
    expect(plan.planId).toBe("free");
    expect(plan.status).toBe("canceled");
  });

  it("acknowledges an event for an unknown session without applying it", async () => {
    const store = new MemoryPlanStore();
    const outcome = await call(store, eventJson({ object: checkoutObject("cs_unknown") }));
    expect(outcome.status).toBe(200);
    expect(outcome.body).toMatchObject({ received: true, applied: false });
  });

  it("acknowledges an unparseable body with a 400 and no change", async () => {
    const store = seededStore();
    const outcome = await handleStripeWebhook({ store, verify: verifyOk }, "not json", "t=1,v1=x");
    expect(outcome.status).toBe(400);
    expect((await store.getPlan(A)).planId).toBe("free");
  });
});
