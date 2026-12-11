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

const DRAFT_KEY = "draft";
const WRITES_KEY = "writes";

/**
 * One object per signed-in user, named org:<orgId>:user:<userId>.
 *
 * All requests for that name reach this one instance, so the purchase-order
 * draft and the rate-limit counter are strongly consistent: two parallel calls
 * cannot both read the same stale count. The MCP handler stays stateless; this
 * object holds application state behind the verified user id, not an MCP
 * session.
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
        ...item,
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

  async removeItem(productId: number): Promise<Draft | null> {
    const draft = await this.readDraft();
    if (!draft) return null;
    const next = { ...draft, items: draft.items.filter((line) => line.productId !== productId) };
    await this.writeDraft(next);
    return next;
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
