/**
 * The two business events this server emits.
 *
 * An event is a small, durable fact about something that already happened.
 * It carries ids and the few numbers a model needs to act on it, never a full
 * record: a customer's email, address or payment details stay in the database
 * behind the tenant's row-level security (book lesson 17.7).
 */
export const EVENT_TYPES = ["order.created", "sales.threshold_reached"] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export interface EventPayloads {
  /** A new order was saved. Enough to mention it; not enough to leak a customer. */
  "order.created": {
    orderId: string;
    total: string;
    customerName: string;
  };
  /** The month's sales crossed the company's configured threshold. */
  "sales.threshold_reached": {
    month: string;
    total: string;
    threshold: string;
  };
}

/**
 * The envelope every event travels in, through the outbox, the queue and a
 * subscriber's Durable Object. `id` is stable across retries, so a receiver
 * that sees it twice can ignore the copy.
 */
export interface TenantEvent<T extends EventType = EventType> {
  id: string;
  type: T;
  orgId: string;
  occurredAt: string;
  data: EventPayloads[T];
}

export function isEventType(value: string): value is EventType {
  return (EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * The natural key that stops the same fact being recorded twice: one event per
 * order, and one threshold event per month. The outbox has a unique index on
 * (org_id, event_type, dedupe_key), so a retried transaction inserts nothing.
 */
export function dedupeKey(type: EventType, data: EventPayloads[EventType]): string {
  return type === "order.created"
    ? (data as EventPayloads["order.created"]).orderId
    : (data as EventPayloads["sales.threshold_reached"]).month;
}

/** One line a model (or a person reading logs) can act on. */
export function describeEvent(event: TenantEvent): string {
  if (event.type === "order.created") {
    const data = event.data as EventPayloads["order.created"];
    return `New order ${data.orderId} for ${data.customerName}, total ${data.total}.`;
  }
  const data = event.data as EventPayloads["sales.threshold_reached"];
  return `Sales for ${data.month} reached ${data.total}, crossing the threshold of ${data.threshold}.`;
}
