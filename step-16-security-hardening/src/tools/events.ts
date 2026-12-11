import { acceptedContent, inputRequired, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DbConfig } from "../db/queries";
import type { UserStateStub } from "../durable/user-state-client";
import { describeEvent, EVENT_TYPES, type TenantEvent } from "../events/events";
import { listRecentEvents } from "../events/outbox";
import { validateWebhookUrl } from "../events/webhook";
import type { TenantContext } from "../tenant";
import { requireScope } from "../security/scopes";
import {
  argsHash,
  checkConfirmation,
  type ConfirmationCodec,
  type ConfirmationPayload,
} from "../security/confirmations";

export interface EventToolsDeps {
  db: DbConfig;
  userState: UserStateStub;
  tenant: TenantContext;
  /** Undefined when REQUEST_STATE_SECRET is not configured. */
  confirmationCodec?: ConfirmationCodec;
}

const confirmAnswerSchema = z.object({
  confirm: z
    .string()
    .max(100)
    .describe('Type the exact word the tool asks for (for example "unsubscribe all").'),
});

function refuse(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

const eventSchema = z.object({
  id: z.string(),
  type: z.enum(EVENT_TYPES),
  orgId: z.string(),
  occurredAt: z.string(),
  data: z.record(z.string(), z.unknown()),
});

const subscriptionSchema = z.object({
  eventType: z.enum(EVENT_TYPES),
  webhookUrl: z.url().optional(),
  createdAt: z.number(),
});

function eventLines(events: TenantEvent[]): string {
  if (events.length === 0) return "No events yet. Events appear when an order is created or a sales threshold is crossed.";
  return events.map((event) => `- [${event.type}] ${describeEvent(event)} (${event.occurredAt})`).join("\n");
}

export function registerEventTools(server: McpServer, deps: EventToolsDeps): void {
  server.registerTool(
    "subscribe_events",
    {
      title: "Subscribe to business events",
      description:
        "Subscribes you to business events (order.created, sales.threshold_reached). " +
        "With a webhook URL (https only) the server posts each event there; without one the event waits in your inbox for check_event_inbox. " +
        "Subscriptions are per user and per company, stored in your Durable Object. " +
        "list_recent_events is the fallback for clients that do not support the MCP Events extension yet.",
      inputSchema: z.object({
        subscriptions: z
          .array(
            z.object({
              eventType: z.enum(EVENT_TYPES).describe("Which event to hear about."),
              webhookUrl: z
                .url()
                .optional()
                .describe("Optional https endpoint. Omit it to receive events in your inbox instead."),
            }),
          )
          .min(1)
          .max(EVENT_TYPES.length * 2),
        replace: z
          .boolean()
          .optional()
          .describe("Replace all existing subscriptions instead of merging (default false)."),
      }),
      outputSchema: z.object({ subscriptions: z.array(subscriptionSchema) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ subscriptions, replace }) => {
      for (const subscription of subscriptions) {
        if (!subscription.webhookUrl) continue;
        const checked = validateWebhookUrl(subscription.webhookUrl);
        if (!checked.ok) {
          return { isError: true, content: [{ type: "text", text: checked.reason }] };
        }
      }

      const existing = replace ? [] : await deps.userState.getEventSubscriptions();
      const merged = [...existing];
      for (const subscription of subscriptions) {
        const index = merged.findIndex(
          (entry) =>
            entry.eventType === subscription.eventType &&
            (entry.webhookUrl ?? "") === (subscription.webhookUrl ?? ""),
        );
        if (index === -1) merged.push({ ...subscription, createdAt: Date.now() });
      }
      const saved = await deps.userState.setEventSubscriptions(
        merged.map(({ eventType, webhookUrl }) => ({ eventType, webhookUrl })),
      );
      return {
        content: [
          {
            type: "text",
            text:
              saved.length === 0
                ? "You are not subscribed to any events."
                : saved
                    .map(
                      (entry) =>
                        `Subscribed to ${entry.eventType} ` +
                        (entry.webhookUrl ? `(webhook ${entry.webhookUrl})` : "(inbox delivery)"),
                    )
                    .join("\n"),
          },
        ],
        structuredContent: { subscriptions: saved },
      };
    },
  );

  server.registerTool(
    "unsubscribe_events",
    {
      title: "Unsubscribe from business events",
      description:
        "Removes the given event types from your subscriptions, or all of them. " +
        "This is destructive, so it asks you to confirm first (an elicitation form, " +
        "or a sealed confirmation token for clients without elicitation).",
      inputSchema: z.object({
        eventTypes: z.array(z.enum(EVENT_TYPES)).optional().describe("Event types to remove."),
        all: z.boolean().optional().describe("Remove every subscription (default false)."),
        previewOnly: z
          .boolean()
          .optional()
          .describe("Return a summary and a sealed token instead of an elicitation (for clients without it)."),
        confirmationToken: z
          .string()
          .max(500)
          .optional()
          .describe("The sealed token from a previewOnly call."),
      }),
      outputSchema: z.object({ subscriptions: z.array(subscriptionSchema) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ eventTypes, all, previewOnly, confirmationToken }, ctx) => {
      const allowed = requireScope(deps.tenant, "unsubscribe_events", "events:manage");
      if (!allowed.ok) return allowed.result;

      const expected: ConfirmationPayload = {
        tool: "unsubscribe_events",
        // Control fields are not part of what the user is confirming.
        argsHash: await argsHash({ eventTypes: eventTypes ?? null, all: all ?? false }),
        word: all ? "unsubscribe all" : "unsubscribe",
      };

      // On an elicitation retry, the seam has already verified and decoded the
      // state (signature, expiry, company+user binding). A token from the
      // two-call fallback is verified here, under the same rules.
      let state: ConfirmationPayload | undefined;
      if (confirmationToken) {
        if (!deps.confirmationCodec) return refuse("Confirmations are not configured on this server.");
        try {
          state = await deps.confirmationCodec.verify(confirmationToken, ctx);
        } catch {
          return refuse(
            "That confirmation token is invalid, expired, or was issued to another user or company.",
          );
        }
      } else {
        state = ctx.mcpReq.requestState<ConfirmationPayload>();
      }

      const answer = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmAnswerSchema) as
        | { confirm: string }
        | undefined;
      if (!answer) {
        if (state) return refuse("A confirmation state came back without an answer.");
        if (!deps.confirmationCodec) return refuse("Confirmations are not configured on this server.");
        const sealed = await deps.confirmationCodec.mint(expected, ctx);
        const message =
          `This removes ${all ? "all of your event subscriptions" : `your subscriptions for ${(eventTypes ?? []).join(", ") || "(none given)"}`}. ` +
          `Type "${expected.word}" to confirm.`;
        if (previewOnly) {
          return refuse(`${message}\n\nNo elicitation? Call again with confirmationToken: ${sealed}`);
        }
        return inputRequired({
          requestState: sealed,
          inputRequests: {
            confirm: inputRequired.elicit({
              message,
              requestedSchema: z.object({
                confirm: z.string().describe(`Type "${expected.word}" to confirm.`),
              }),
            }),
          },
        });
      }

      const check = checkConfirmation(state, expected);
      if (!check.ok) return refuse(check.reason);
      if (answer.confirm !== expected.word) {
        return refuse(`The typed text did not match "${expected.word}".`);
      }

      const existing = await deps.userState.getEventSubscriptions();
      const remaining = all ? [] : existing.filter((entry) => !(eventTypes ?? []).includes(entry.eventType));
      const saved = await deps.userState.setEventSubscriptions(
        remaining.map(({ eventType, webhookUrl }) => ({ eventType, webhookUrl })),
      );
      return {
        content: [
          {
            type: "text",
            text: saved.length === 0 ? "You are not subscribed to any events." : `Still subscribed to ${saved.map((e) => e.eventType).join(", ")}.`,
          },
        ],
        structuredContent: { subscriptions: saved },
      };
    },
  );

  server.registerTool(
    "list_recent_events",
    {
      title: "List recent business events",
      description:
        "The fallback for clients without MCP Events support: lists recent events for your company, newest first, " +
        "from the event outbox. Pass the newest event's occurredAt as `since` to poll for what happened after it. " +
        "Only your company's events are returned.",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).optional().describe("How many events (default 20)."),
        since: z
          .string()
          .optional()
          .describe("ISO timestamp: only events newer than it (use the last seen event's occurredAt)."),
      }),
      outputSchema: z.object({ count: z.number(), events: z.array(eventSchema) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit, since }) => {
      const events = await listRecentEvents(deps.db, { limit, since });
      return {
        content: [{ type: "text", text: eventLines(events) }],
        structuredContent: { count: events.length, events },
      };
    },
  );

  server.registerTool(
    "check_event_inbox",
    {
      title: "Check your event inbox",
      description:
        "Lists events delivered to you (push mode) when you subscribed without a webhook, newest first. " +
        "The inbox keeps the newest 50 and is read-only: nothing is deleted by checking it.",
      inputSchema: z.object({}),
      outputSchema: z.object({ count: z.number(), events: z.array(eventSchema) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const inbox = await deps.userState.listEventInbox();
      const events = inbox.map((entry) => entry.event);
      return {
        content: [{ type: "text", text: eventLines(events) }],
        structuredContent: { count: events.length, events },
      };
    },
  );
}
