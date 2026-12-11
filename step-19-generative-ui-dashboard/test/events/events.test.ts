import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import {
  decideDelivery,
  pushInbox,
  rememberDelivered,
  type DeliveryState,
  type InboxEvent,
} from "../../src/events/delivery";
import type { TenantEvent } from "../../src/events/events";
import { fanOutEvents, type FanoutEnv } from "../../src/events/consumer";
import { validateWebhookUrl } from "../../src/events/webhook";
import type { EventAcceptance } from "../../src/durable/user-state";
import type { UserStateStub } from "../../src/durable/user-state-client";

const orderEvent: TenantEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  type: "order.created",
  orgId: "org-a",
  occurredAt: "2026-01-01T00:00:00.000Z",
  data: { orderId: "ORD-1", total: "100.00", customerName: "Karachi Foods" },
};

describe("delivery decisions", () => {
  const state: DeliveryState = {
    deliveredIds: [],
    subscriptions: [{ eventType: "order.created" }],
  };

  it("delivers a subscribed, unseen event", () => {
    expect(decideDelivery(state, orderEvent)).toEqual({
      deliver: true,
      duplicate: false,
      webhookUrl: undefined,
    });
  });

  it("ignores the same event id twice", () => {
    const second = decideDelivery({ ...state, deliveredIds: [orderEvent.id] }, orderEvent);
    expect(second).toEqual({ deliver: false, duplicate: true });
  });

  it("does not deliver an event the user did not subscribe to", () => {
    const other = decideDelivery({ ...state, subscriptions: [] }, orderEvent);
    expect(other).toEqual({ deliver: false, duplicate: false });
  });

  it("returns the webhook when the subscription has one", () => {
    const decision = decideDelivery(
      { ...state, subscriptions: [{ eventType: "order.created", webhookUrl: "https://example.com/h" }] },
      orderEvent,
    );
    expect(decision.webhookUrl).toBe("https://example.com/h");
  });
});

describe("bounded per-user state", () => {
  it("keeps the inbox newest first and capped", () => {
    let inbox: InboxEvent[] = [];
    for (let index = 0; index < 5; index++) {
      inbox = pushInbox(
        inbox,
        { event: { ...orderEvent, id: `id-${index}` }, receivedAt: index },
        3,
      );
    }
    expect(inbox.map((entry) => entry.event.id)).toEqual(["id-4", "id-3", "id-2"]);
  });

  it("keeps the dedup list capped without duplicates", () => {
    let ids: string[] = [];
    for (let index = 0; index < 4; index++) ids = rememberDelivered(ids, `id-${index}`, 2);
    expect(ids).toEqual(["id-3", "id-2"]);
    expect(rememberDelivered(ids, "id-3", 2)).toEqual(["id-3", "id-2"]);
  });
});

describe("webhook URL checks", () => {
  it("accepts a public https URL", () => {
    expect(validateWebhookUrl("https://example.com/hooks/orders")).toEqual({
      ok: true,
      url: new URL("https://example.com/hooks/orders"),
    });
  });

  it.each([
    "http://example.com/hook",
    "https://localhost/hook",
    "https://127.0.0.1/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://10.0.0.5/hook",
    "https://192.168.1.10/hook",
    "https://[::1]/hook",
    "https://user:pass@example.com/hook",
    "not a url",
  ])("rejects %s", (url) => {
    expect(validateWebhookUrl(url).ok).toBe(false);
  });
});

// --- fan-out with fakes: no database, no Workers runtime ---

interface FakeState {
  subscriptions: { eventType: "order.created" | "sales.threshold_reached"; webhookUrl?: string }[];
  deliveredIds: string[];
  inbox: TenantEvent[];
}

function fakeEnv(membersByOrg: Record<string, string[]>, states: Map<string, FakeState>): FanoutEnv {
  const d1 = {
    prepare: () => ({
      bind: (orgId: string) => ({
        all: async () => ({
          results: (membersByOrg[orgId] ?? []).map((userId) => ({ userId })),
        }),
      }),
    }),
  } as unknown as Pick<D1Database, "prepare">;

  const userState = {
    idFromName: (name: string) => name,
    get: (name: string) => {
      const state: FakeState = states.get(name) ?? {
        subscriptions: [],
        deliveredIds: [],
        inbox: [],
      };
      states.set(name, state);
      const stub: Pick<UserStateStub, "acceptEvent" | "recordEventDelivery"> = {
        async acceptEvent(event: TenantEvent): Promise<EventAcceptance> {
          const decision = decideDelivery(state, event);
          if (decision.deliver && !decision.webhookUrl) {
            state.inbox.push(event);
            state.deliveredIds.push(event.id);
          }
          return decision;
        },
        async recordEventDelivery(eventId: string, ok: boolean): Promise<void> {
          if (ok) state.deliveredIds.push(eventId);
        },
      };
      return stub;
    },
  };

  return { learn_mcp_step_19_auth: d1, USER_STATE: userState } as unknown as FanoutEnv;
}

const inboxSubscription = { eventType: "order.created" as const };

describe("event fan-out across companies", () => {
  it("never delivers one company's event to another company's subscriber", async () => {
    const states = new Map<string, FakeState>([
      ["org:org-a:user:u1", { subscriptions: [inboxSubscription], deliveredIds: [], inbox: [] }],
      ["org:org-b:user:u2", { subscriptions: [inboxSubscription], deliveredIds: [], inbox: [] }],
    ]);
    const env = fakeEnv({ "org-a": ["u1"], "org-b": ["u2"] }, states);

    const { result } = await fanOutEvents(env, "org-a", [orderEvent]);

    expect(result.delivered).toBe(1);
    expect(states.get("org:org-a:user:u1")?.inbox).toHaveLength(1);
    expect(states.get("org:org-b:user:u2")?.inbox).toHaveLength(0);
  });

  it("ignores a duplicate delivery of the same event id", async () => {
    const states = new Map<string, FakeState>([
      ["org:org-a:user:u1", { subscriptions: [inboxSubscription], deliveredIds: [], inbox: [] }],
    ]);
    const env = fakeEnv({ "org-a": ["u1"] }, states);

    await fanOutEvents(env, "org-a", [orderEvent]);
    const { result } = await fanOutEvents(env, "org-a", [orderEvent]);

    expect(result.duplicates).toBe(1);
    expect(states.get("org:org-a:user:u1")?.inbox).toHaveLength(1);
  });

  it("keeps an event in the outbox when its webhook is unsafe", async () => {
    const states = new Map<string, FakeState>([
      [
        "org:org-a:user:u1",
        { subscriptions: [{ eventType: "order.created", webhookUrl: "http://169.254.169.254/" }], deliveredIds: [], inbox: [] },
      ],
    ]);
    const env = fakeEnv({ "org-a": ["u1"] }, states);

    const { result, fullyDelivered } = await fanOutEvents(env, "org-a", [orderEvent]);

    expect(result.failed).toBe(1);
    expect(fullyDelivered).toEqual([]);
  });
});

