# Step 15 notes: Events

Live `/mcp` URL: _TODO after deploy_ (for example `https://learn-mcp-step-15.<your-subdomain>.workers.dev/mcp`)

## Client support for the Events extension

The MCP Events extension (`io.modelcontextprotocol/events`) is Beta, with three delivery modes:
poll, push and webhook. Check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix)
before testing. As of November 2026 it listed no Events support in Claude and webhook-only
support in ChatGPT. The server keeps working in both clients either way, because
`list_recent_events` is a plain tool fallback.

## What this step adds

- Two events: `order.created` (order id, total and customer name only, never email or
  address) and `sales.threshold_reached` (month, month-to-date total, threshold).
- A transactional outbox table, `sales.event_outbox`, written by `create_order` in the
  same transaction as the order. A rolled-back order never sends an event, and a
  committed order never loses one, even if the queue is down.
- Event delivery through a Cloudflare Queue (`learn-mcp-step-15-events`), so a slow
  webhook never blocks the tool call.
- Subscriptions, the dedup list, the inbox and the last threshold sent live in each
  user's `UserState` Durable Object (`org:<orgId>:user:<userId>`).
- Tools: `subscribe_events`, `unsubscribe_events`, `list_recent_events` (the poll
  fallback) and `check_event_inbox` (push mode).

## Design trade-off: per-user Durable Object or per-company one

I kept subscriptions in each user's own `UserState` object (one per user, as step 11
already named them) rather than one object per company. It is simple and it keeps a
user's inbox and dedup list private to that user, but a company-wide event
(`sales.threshold_reached`) must fan out: the consumer lists the company's current
members from D1 and visits each user's object. The alternative, one object per company,
would fan out in one place but would hold every member's subscriptions and inbox in a
single hot object, and one user's data would sit beside another's. With a handful of
events per month the fan-out is cheap, so per-user wins here. The database-level unique
key `(org_id, event_type, dedupe_key)` stops the same threshold event being written once
per order.

## Manual setup (resources are per step)

1. Neon: create the `step-15` branch from step 14's branch, then run
   `npm run migrate` against it (it applies `0012_events.sql`).
2. Copy `.dev.vars.example` to `.dev.vars`, fill in the connection strings and
   generate a new `BETTER_AUTH_SECRET`.
3. Create the step's own resources and paste the ids into `wrangler.jsonc`:
   `npx wrangler kv namespace create learn-mcp-step-15-settings`,
   `npx wrangler d1 create learn-mcp-step-15-auth`,
   `npx wrangler hyperdrive create learn-mcp-step-15-shared --connection-string "<app_connector string>" --caching-disabled`,
   `npx wrangler queues create learn-mcp-step-15-order-imports`,
   `npx wrangler queues create learn-mcp-step-15-order-imports-dlq`,
   `npx wrangler queues create learn-mcp-step-15-events`,
   `npx wrangler queues create learn-mcp-step-15-events-dlq`.
4. Apply the D1 migrations (`npx wrangler d1 migrations apply learn-mcp-step-15-auth --remote`),
   deploy (`npm run deploy`) and add the `/mcp` URL above.

## Trying it

- `create_order` writes `order.created`. Set a low threshold with
  `update_company_settings` (admin), then create an order that crosses it to get
  `sales.threshold_reached`.
- `subscribe_events` with no webhook, then `check_event_inbox` after the next order.
- `list_recent_events` works in any client, with or without Events support.
- A webhook subscription needs a public https endpoint. Local and private addresses
  are refused, and redirects are never followed.

## Tests

`npm test` covers the delivery rules (dedup by event id, no event without a
subscription), the webhook URL checks (http, localhost, private IPs and credentials are
refused), and a fan-out test with fake D1 and Durable Objects proving that one
company's event never reaches another company's subscriber and that a repeated
delivery lands once.

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
