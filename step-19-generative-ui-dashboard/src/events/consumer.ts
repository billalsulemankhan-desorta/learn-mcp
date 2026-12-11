import type { D1Database } from "@cloudflare/workers-types";
import type { DbConfig } from "../db/queries";
import { resolveConnectionString, type DataEnv } from "../db/pg";
import { withSpan } from "../observability";
import { resolveTenantEnvelope, type TenantEnvelope } from "../tenant";
import { getUserState, type UserStateNamespace } from "../durable/user-state-client";
import { loadEvents, markEventsPublished, unpublishedEventIds } from "./outbox";
import { postWebhook, validateWebhookUrl } from "./webhook";
import type { TenantEvent } from "./events";

/**
 * One queue message: a tenant envelope plus the events it should deliver.
 * The envelope is carried so the handler can re-check membership at run time,
 * long after the tool call that wrote the event.
 */
export interface EventMessage extends TenantEnvelope {
  eventIds: string[];
}

export interface EventQueue {
  // Queue.send resolves with queue metadata; callers here only await it.
  send(body: EventMessage): Promise<unknown>;
}

export interface EventConsumerEnv extends DataEnv {
  learn_mcp_step_19_auth: D1Database;
  USER_STATE: UserStateNamespace;
}

export interface FanoutResult {
  events: number;
  delivered: number;
  duplicates: number;
  failed: number;
}

/**
 * Publishes outbox events to the company's subscribers.
 *
 * Every recipient is a current member, read from D1 now (not from a list
 * captured earlier), and each user's own Durable Object decides whether they
 * subscribed and whether this event id was already delivered.
 */
export async function processEventMessage(
  env: EventConsumerEnv,
  message: EventMessage,
): Promise<FanoutResult> {
  const db: DbConfig = { databaseUrl: resolveConnectionString(env), orgId: message.orgId };

  // Authority at run time: if the user who caused the event lost access, say
  // so in the logs. The event itself already committed for the company, so it
  // is still delivered to the company's current members, each re-checked below.
  const origin = await resolveTenantEnvelope(env.learn_mcp_step_19_auth, message);
  if (!origin.ok) {
    console.warn(`[events] origin user no longer authorized (${origin.reason}); fanning out by company`);
  }

  const events = await loadEvents(db, message.eventIds);
  if (events.length === 0) return { events: 0, delivered: 0, duplicates: 0, failed: 0 };

  const { result, fullyDelivered } = await fanOutEvents(env, message.orgId, events);

  await markEventsPublished(db, fullyDelivered);
  if (result.failed > 0) {
    throw new Error(
      `${result.failed} event delivery attempt(s) failed; the message will retry`,
    );
  }
  return result;
}

export interface FanoutEnv {
  learn_mcp_step_19_auth: Pick<D1Database, "prepare">;
  USER_STATE: UserStateNamespace;
}

/**
 * Delivers events to current members of one company.
 *
 * Separated from the outbox reads so a test can prove, with a fake D1 and fake
 * Durable Objects, that one company's events never reach another company and
 * that a repeated delivery is ignored.
 */
export async function fanOutEvents(
  env: FanoutEnv,
  orgId: string,
  events: TenantEvent[],
): Promise<{ result: FanoutResult; fullyDelivered: string[] }> {
  const result: FanoutResult = { events: events.length, delivered: 0, duplicates: 0, failed: 0 };

  const members = await env.learn_mcp_step_19_auth
    .prepare("SELECT userId FROM member WHERE organizationId = ?")
    .bind(orgId)
    .all<{ userId: string }>();
  const recipients = members.results ?? [];

  const fullyDelivered: string[] = [];
  for (const event of events) {
    let eventFailed = false;

    for (const member of recipients) {
      const stub = getUserState(env as never, { orgId, userId: member.userId });
      const acceptance = await stub.acceptEvent(event);
      if (acceptance.duplicate) {
        result.duplicates++;
        continue;
      }
      if (!acceptance.deliver) continue;

      if (!acceptance.webhookUrl) {
        // Push mode: the event is in the user's inbox for a client to pick up.
        result.delivered++;
        continue;
      }

      // Check the URL again at delivery time: it was stored earlier and the
      // rules must not depend on the earlier check having been right.
      const checked = validateWebhookUrl(acceptance.webhookUrl);
      if (!checked.ok) {
        console.warn(`[events] refusing webhook: ${checked.reason}`);
        eventFailed = true;
        result.failed++;
        continue;
      }
      const sent = await postWebhook(checked.url, event);
      await stub.recordEventDelivery(event.id, sent.ok);
      if (sent.ok) {
        result.delivered++;
      } else {
        console.warn(`[events] webhook failed: ${sent.reason}`);
        eventFailed = true;
        result.failed++;
      }
    }

    // Only a fully handled event leaves the outbox. A partial failure retries
    // the message; the users who already got it ignore the copy by event id.
    if (!eventFailed) fullyDelivered.push(event.id);
  }

  return { result, fullyDelivered };
}

/**
 * Sends every unpublished event for a company to the event queue.
 *
 * Called after a write commits. If the send fails, the rows stay in the
 * outbox: nothing is lost, list_recent_events still shows them, and the next
 * write for that company tries again.
 */
export async function flushEventOutbox(
  queue: EventQueue | undefined,
  db: DbConfig,
  envelope: TenantEnvelope,
): Promise<void> {
  if (!queue) return;
  try {
    // A span around the queue send: the tool call ends before the consumer runs,
    // but this shows whether handing the events to the queue was slow or failed.
    await withSpan(
      "queue.publish",
      {
        "messaging.system": "cloudflare-queues",
        "messaging.destination.name": "events",
        "tenant.org_id": envelope.orgId,
      },
      async () => {
        const eventIds = await unpublishedEventIds(db);
        if (eventIds.length > 0) {
          await queue.send({ ...envelope, eventIds });
        }
      },
    );
  } catch (err) {
    // The event is committed in the outbox; a later write retries the send.
    console.error("[events] could not publish the outbox (it is kept):", err);
  }
}

/** A message that ran out of retries: give up loudly, but stop retrying. */
export async function processDeadLetterEventMessage(
  env: EventConsumerEnv,
  message: EventMessage,
): Promise<void> {
  const db: DbConfig = { databaseUrl: resolveConnectionString(env), orgId: message.orgId };
  console.error(
    `[events] giving up on ${message.eventIds.length} event(s) for company ${message.orgId} after repeated failures`,
  );
  await markEventsPublished(db, message.eventIds);
}

