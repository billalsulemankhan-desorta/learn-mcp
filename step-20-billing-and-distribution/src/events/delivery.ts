import type { EventType, TenantEvent } from "./events";

/**
 * Pure delivery decisions, kept out of the Durable Object so they can be
 * tested without the Workers runtime. The object owns the storage; these
 * functions own the rules.
 */
export interface EventSubscription {
  eventType: EventType;
  /** Optional https endpoint. Without one, the event waits in the inbox. */
  webhookUrl?: string;
  createdAt: number;
}

export interface InboxEvent {
  event: TenantEvent;
  receivedAt: number;
}

export interface EventAcceptance {
  /** True when this event is new and the subscriber wants it. */
  deliver: boolean;
  /** True when this exact event id was already handled. */
  duplicate: boolean;
  webhookUrl?: string;
}

export interface DeliveryState {
  deliveredIds: string[];
  subscriptions: Pick<EventSubscription, "eventType" | "webhookUrl">[];
}

/**
 * Decides whether one event reaches one user.
 *
 * Delivery is idempotent: the queue is at least once, so the same event can
 * arrive twice and the delivered-id list makes the second copy a no-op.
 */
export function decideDelivery(state: DeliveryState, event: TenantEvent): EventAcceptance {
  if (state.deliveredIds.includes(event.id)) {
    return { deliver: false, duplicate: true };
  }
  const subscription = state.subscriptions.find((entry) => entry.eventType === event.type);
  if (!subscription) {
    return { deliver: false, duplicate: false };
  }
  return { deliver: true, duplicate: false, webhookUrl: subscription.webhookUrl };
}

/** Newest first, capped: the inbox is a short buffer, not a database. */
export function pushInbox(inbox: InboxEvent[], entry: InboxEvent, max: number): InboxEvent[] {
  return [entry, ...inbox].slice(0, max);
}

/** Keeps the dedup list bounded, newest id first. */
export function rememberDelivered(deliveredIds: string[], eventId: string, max: number): string[] {
  if (deliveredIds.includes(eventId)) return deliveredIds;
  return [eventId, ...deliveredIds].slice(0, max);
}
