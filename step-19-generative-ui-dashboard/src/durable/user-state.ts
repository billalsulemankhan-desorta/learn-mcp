import { DurableObject } from "cloudflare:workers";
import {
  DRAFT_TTL_MS,
  MAX_DRAFT_ITEMS,
  MAX_DRAFT_QUANTITY,
  mergeDraftItem,
  type Draft,
  type DraftHeader,
  type DraftItem,
} from "./draft";
import { takeToken, type WriteTokenResult } from "./rate-limit";
import type { EventType, TenantEvent } from "../events/events";
import {
  decideDelivery,
  pushInbox,
  rememberDelivered,
  type EventAcceptance,
  type EventSubscription,
  type InboxEvent,
} from "../events/delivery";

export type { EventAcceptance, EventSubscription, InboxEvent };

const DRAFT_KEY = "draft";
const WRITES_KEY = "writes";
const SUBSCRIPTIONS_KEY = "event-subscriptions";
const DELIVERED_KEY = "event-delivered";
const INBOX_KEY = "event-inbox";
const LAST_THRESHOLD_KEY = "event-last-threshold";

export interface LastThreshold {
  month: string;
  total: string;
  sentAt: number;
}

/** Keep the inbox and the dedup list small: this object is not a database. */
const MAX_INBOX = 50;
const MAX_DELIVERED_IDS = 500;

/**
 * One object per signed-in user, named org:<orgId>:user:<userId>.
 *
 * All requests for that name reach this one instance, so the draft and the
 * rate-limit counter are strongly consistent: two parallel calls cannot both
 * read the same stale count.
 *
 * The MCP handler stays stateless; this object holds application state behind
 * the verified user id, not an MCP session.
 */
export class UserState extends DurableObject {
  private async readDraft(): Promise<Draft | null> {
    return (await this.ctx.storage.get<Draft>(DRAFT_KEY)) ?? null;
  }

  private async writeDraft(draft: Draft): Promise<void> {
    draft.updatedAt = Date.now();
    await this.ctx.storage.put(DRAFT_KEY, draft);
    // An alarm wakes this object even when no request arrives.
    await this.ctx.storage.setAlarm(draft.updatedAt + DRAFT_TTL_MS);
  }

  async addItem(item: DraftItem, header: DraftHeader = {}): Promise<Draft> {
    const current: Draft = (await this.readDraft()) ?? {
      items: [],
      updatedAt: Date.now(),
      submitting: false,
    };
    const draft: Draft = {
      ...current,
      ...Object.fromEntries(Object.entries(header).filter(([, value]) => value !== undefined)),
      items: mergeDraftItem(current.items, {
        productName: item.productName,
        quantity: Math.min(MAX_DRAFT_QUANTITY, item.quantity),
      }),
      submitting: false,
    };
    if (draft.items.length > MAX_DRAFT_ITEMS) {
      throw new Error(`A draft holds at most ${MAX_DRAFT_ITEMS} products.`);
    }
    await this.writeDraft(draft);
    return draft;
  }

  async view(): Promise<Draft | null> {
    return this.readDraft();
  }

  async clear(): Promise<void> {
    await this.ctx.storage.delete(DRAFT_KEY);
    await this.ctx.storage.deleteAlarm();
  }

  /**
   * Marks the draft as being submitted and returns it. A second submit while
   * the first is in flight gets null, so one draft cannot become two orders.
   */
  async beginSubmit(): Promise<Draft | null> {
    const draft = await this.readDraft();
    if (!draft || draft.submitting) return null;
    await this.ctx.storage.put(DRAFT_KEY, { ...draft, submitting: true });
    return draft;
  }

  /** Clears the draft when the order was saved, otherwise unlocks it. */
  async endSubmit(saved: boolean): Promise<void> {
    if (saved) {
      await this.clear();
      return;
    }
    const draft = await this.readDraft();
    if (draft) await this.ctx.storage.put(DRAFT_KEY, { ...draft, submitting: false });
  }

  /** Exact per-user write limit: 20 calls in any 60 seconds. */
  async takeWriteToken(): Promise<WriteTokenResult> {
    const now = Date.now();
    const timestamps = (await this.ctx.storage.get<number[]>(WRITES_KEY)) ?? [];
    const result = takeToken(timestamps, now);
    await this.ctx.storage.put(WRITES_KEY, result.timestamps);
    return {
      allowed: result.allowed,
      remaining: result.remaining,
      retryAfterMs: result.retryAfterMs,
    };
  }

  // --- events: subscriptions, dedup and the per-user inbox ---

  /** Replaces this user's subscriptions (the client sends the full list). */
  async setEventSubscriptions(
    subscriptions: { eventType: EventType; webhookUrl?: string }[],
  ): Promise<EventSubscription[]> {
    const now = Date.now();
    const seen = new Set<string>();
    const next: EventSubscription[] = [];
    for (const subscription of subscriptions) {
      const key = `${subscription.eventType}|${subscription.webhookUrl ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({ ...subscription, createdAt: now });
    }
    await this.ctx.storage.put(SUBSCRIPTIONS_KEY, next);
    return next;
  }

  async getEventSubscriptions(): Promise<EventSubscription[]> {
    return (await this.ctx.storage.get<EventSubscription[]>(SUBSCRIPTIONS_KEY)) ?? [];
  }

  /**
   * Decides whether one event should reach this user.
   *
   * The delivered-id list makes delivery idempotent: the queue is at least
   * once, so the same event can arrive twice. A webhook event is only marked
   * delivered after the send succeeds (recordEventDelivery), so a failed
   * webhook is retried instead of silently lost.
   */
  async acceptEvent(event: TenantEvent): Promise<EventAcceptance> {
    const deliveredIds = (await this.ctx.storage.get<string[]>(DELIVERED_KEY)) ?? [];
    const subscriptions = await this.getEventSubscriptions();
    const decision = decideDelivery({ deliveredIds, subscriptions }, event);
    if (!decision.deliver) return decision;

    // The last threshold this user was told about, so the same month is not
    // announced again even if the outbox is replayed.
    if (event.type === "sales.threshold_reached") {
      const data = event.data as { month: string; total: string };
      await this.ctx.storage.put<LastThreshold>(LAST_THRESHOLD_KEY, {
        month: data.month,
        total: data.total,
        sentAt: Date.now(),
      });
    }

    if (!decision.webhookUrl) {
      const inbox = (await this.ctx.storage.get<InboxEvent[]>(INBOX_KEY)) ?? [];
      const next = pushInbox(inbox, { event, receivedAt: Date.now() }, MAX_INBOX);
      await this.ctx.storage.put(INBOX_KEY, next);
      await this.recordEventDelivery(event.id, true);
    }

    return decision;
  }

  /** Records the outcome of a delivery attempt; a success adds the dedup id. */
  async recordEventDelivery(eventId: string, ok: boolean): Promise<void> {
    if (!ok) return;
    const delivered = (await this.ctx.storage.get<string[]>(DELIVERED_KEY)) ?? [];
    await this.ctx.storage.put(
      DELIVERED_KEY,
      rememberDelivered(delivered, eventId, MAX_DELIVERED_IDS),
    );
  }

  /** The last sales threshold this user heard about (per month, deduped). */
  async getLastThresholdSent(): Promise<LastThreshold | null> {
    return (await this.ctx.storage.get<LastThreshold>(LAST_THRESHOLD_KEY)) ?? null;
  }

  /** What a push client (or check_event_inbox) gets: newest first. */
  async listEventInbox(): Promise<InboxEvent[]> {
    return (await this.ctx.storage.get<InboxEvent[]>(INBOX_KEY)) ?? [];
  }

  async clearEventInbox(): Promise<void> {
    await this.ctx.storage.delete(INBOX_KEY);
  }

  /**
   * Clears a draft left untouched for a day. If no request arrives, the
   * object is evicted from memory but its storage and alarm persist, and
   * Cloudflare wakes it to run this.
   */
  async alarm(): Promise<void> {
    const draft = await this.readDraft();
    if (!draft) return;
    const idleFor = Date.now() - draft.updatedAt;
    if (idleFor >= DRAFT_TTL_MS) {
      await this.ctx.storage.delete(DRAFT_KEY);
      return;
    }
    await this.ctx.storage.setAlarm(Date.now() + (DRAFT_TTL_MS - idleFor));
  }
}
