Live `/mcp` URL: `https://<paste your deployed /mcp URL here>`

# Step 20 notes: billing and distribution

## What this step adds

- **Three plans in Neon** (`src/billing/plans.ts`): Free (50 units/month), Pro
  (1,000), Team (5,000). Limits are in tool-call units, so expensive work costs
  more (`TOOL_COSTS`).
- **A plan and usage check on every tool call** (`src/billing/gate.ts`): the
  server reads the company's plan and reserves the call's units in a per-company
  Durable Object (`src/durable/company-usage.ts`, named `org:<orgId>`). At the
  limit it returns a clear message with an upgrade link and the tool does not
  run. `get_my_plan` and `upgrade_plan` stay reachable.
- **Stripe Checkout and webhooks** (`src/billing/stripe.ts`, `src/billing/store.ts`,
  `src/billing/webhook.ts`): Checkout sessions are created on the server for the
  signed-in company (owner/admin only) and recorded in Neon. `POST
  /billing/webhook` verifies Stripe's signature over the raw body, finds the
  company from that stored session id (never metadata), processes each event id
  once, and ignores events older than the plan change already applied.
- **Payment outside the chat** (`src/tools/billing.ts`): `upgrade_plan` returns
  `input_required` with a URL-mode elicitation to Stripe Checkout, or a plain
  link plus a sealed token for clients without elicitation. `get_my_plan` shows
  the plan and usage in a widget (`ui://stockroom/my-plan.html`) whose upgrade
  button opens Stripe with `openLink` - no card field anywhere.
- **Costly actions ask first**: `start_sales_report` uses a form-mode
  elicitation when the report would use a large share of the plan (for example
  25 of 50 units on Free), stating the cost before it runs.
- **Run-time plan checks for queued work**: the sales report Workflow and the
  import queue consumer re-check the plan before acting, so a cancellation
  stops work that was queued earlier.
- **Distribution pack** (`DISTRIBUTION.md`): directory checklists, privacy
  policy and terms drafts, a reviewer test-account plan, screenshots to take,
  and the ChatGPT setting (`UPGRADE_LINKS=off`) that keeps limits but hides
  upgrade links.

## Manual setup

The Stripe keys in `.dev.vars.example` (and in `DEPLOYMENT.md`) are
placeholders. Nothing in the repo contains a real key.

1. Create a free Stripe account and stay in **test mode**.
2. In the test dashboard, create two products (Pro, Team) with monthly recurring
   prices, and copy the `price_...` ids.
3. Copy `.dev.vars.example` to `.dev.vars` and fill in:
   `STRIPE_SECRET_KEY=sk_test_...`, `STRIPE_WEBHOOK_SECRET=whsec_...`,
   `STRIPE_PRICE_PRO=price_...`, `STRIPE_PRICE_TEAM=price_...`.
4. Apply the Neon migrations (the new `0014_billing.sql` creates the plan,
   Checkout and event tables).
5. Deploy, then add the webhook endpoint in Stripe
   (`https://<your-worker>/billing/webhook`) for `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated` and
   `customer.subscription.deleted`.
6. Deploy and take the screenshots (`claude.png`, `chatgpt.png`) - these are
   your job, not something the code can do.

Without Stripe the server still works: every company is on the free plan and
`upgrade_plan` explains what to configure.

## How to test

With the Stripe CLI (test mode):

```powershell
stripe login
stripe listen --forward-to http://localhost:8787/billing/webhook
# copy the whsec_... it prints into .dev.vars, then:
npm run dev
```

- Pay with the test card `4242 4242 4242 4242`, any future expiry, any CVC and
  any postal code.
- Other test cards: `4000 0025 0000 3155` asks for 3-D Secure,
  `4000 0000 0000 9995` is declined (insufficient funds),
  `4000 0000 0000 0002` is a generic decline. See Stripe's test-card docs.
- Replay an event: `stripe events resend <evt_...>` - the plan must not change a
  second time (the event id is recorded once).
- Trigger a subscription cancellation in the dashboard (or
  `stripe subscriptions cancel <sub_...>`), then ask `get_my_plan`: the plan
  drops to Free and queued report/import work stops at its next check.
- Reach the limit on the free plan (50 units) and check the refusal message and
  the upgrade link.

The automated tests use an in-memory Stripe and never a real key or network:

```powershell
npm test          # test/billing/*, test/workers/company-usage.test.ts, ...
```

## Reflection

- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
