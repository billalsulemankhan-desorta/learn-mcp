# Security model for the Stockroom sales MCP server

This is the threat model for the server at the end of step 20. It lists what we
protect, who might attack it, where the entry points are, and each risk with its
fix and the test that proves it.

## 1. What we protect (assets)

- **Business data**: each company's orders, customers, products, settings,
  imports, reports and audit log, in Neon.
- **Identity and membership**: who a user is, which company they belong to and
  their role, in D1.
- **Auth material**: the `BETTER_AUTH_SECRET`, the `REQUEST_STATE_SECRET`, Neon
  credentials, OAuth tokens, and the Stripe secret and webhook keys.
- **The ability to write**: creating orders and changing settings costs money
  and changes records.
- **The plan and the money**: each company's plan, its subscription status, its
  monthly usage counter, and the Checkout sessions that can change them.
- **Availability and cost**: Workers, Queues, Workflows, AI calls and Stripe all
  bill.

## 2. Who might attack (attackers)

- A **malicious or careless member** of one company, trying to reach another
  company's data, to exceed their role, or to upgrade the company without paying.
- A **removed or demoted user** whose token is still valid, or whose background
  job is still running.
- A **holder of a stolen token** issued for a different app or server.
- **Content** the model reads: an imported customer name, a product name or an
  event payload written by an outsider, carrying instructions.
- A **buggy or compromised client** that replies with a changed or replayed
  confirmation.
- A **forged or replayed Stripe webhook**, or a Checkout event whose metadata
  names a company that did not pay.
- **Automated abuse** that runs up cost.

## 3. Entry points

- `POST /mcp` (tool calls, resources, prompts), behind OAuth.
- `POST /billing/webhook` (Stripe), with no user: the signature is its only credential.
- The OAuth and Better Auth routes under `/api/auth/*`, plus the sign-in,
  consent, invitation and billing-return pages.
- Queue consumers (imports, events), the sales report Workflow, the `UserState`
  Durable Object, and Tasks.
- Widgets rendered in the host iframe, and skills served as resources.
- Anything the model can be tricked into calling: every tool is an entry point.

## 4. Risks, ranked, with fixes and proof

| # | Risk | Fix | Test that proves it |
|---|------|-----|---------------------|
| 1 | **Cross-company data access** through a guessed order id, an injected company name or a shared cache | The company comes only from the verified token (`resolveTenantContext`); no tool takes an org or user id; every row carries `org_id` with forced RLS; KV, DO and cache keys start with `org:<orgId>`; D1 membership is re-read per request | `test/tenancy/cross-tenant.integration.test.ts`, `test/tenancy/tenant-context.test.ts`, `test/tenancy/kv-isolation.test.ts`, `test/events/events.test.ts` ("never delivers one company's event to another company's subscriber") |
| 2 | **A token for another server or an expired token** is replayed here | The SDK's auth guard checks the resource; a second explicit check (`tokenProblems`) refuses a wrong audience, missing/expired `exp` or untrusted issuer, with 401 | `test/security/security.test.ts` ("refuses a token issued for another server", "refuses an expired token...", "refuses a token from an untrusted issuer") |
| 3 | **Prompt injection** from database text, CSV imports or events turns a read into a write | Untrusted text is marked and capped before it reaches the model; all SQL is fixed and parameterized (the model never supplies SQL); writes only happen through `create_order` with a Zod-validated schema; widgets use React, which escapes text (no `dangerouslySetInnerHTML` anywhere) | `test/security/security.test.ts` ("keeps an injected instruction as data, not as a new sentence", "marks data and strips control characters"), `test/tenancy/tool-schemas.test.ts` |
| 4 | **Over-powerful tools**: a member writes orders or changes settings | Least privilege by role (`scopesForRole`), checked per tool before any DB access (`requireScope`), plus the existing admin check in the database-backed tools | `test/security/security.test.ts` ("gives a member read and events, but not writes or admin", "refuses with a clear 403-style message") |
| 5 | **A destructive action runs without approval, or a confirmation is replayed** | `unsubscribe_events` returns `input_required` with a form elicitation; `requestState` is sealed by the SDK codec (HMAC-SHA256, expiry) bound to company and user, and the signed payload holds the tool and an argument hash; a two-call fallback (`previewOnly` then `confirmationToken`) covers clients without elicitation | `test/security/security.test.ts` ("refuses a token replayed by a user from another company", "refuses a tampered token", "refuses an expired token", "refuses a token whose payload no longer matches the call") |
| 6 | **Stale authority**: a removed or demoted user's background work still acts | Every queue message, Workflow step and task carries the tenant envelope and re-checks membership and role in D1 before acting; event fan-out lists current members at delivery time; a failed check stops the work and records why | `test/tenancy/tenant-context.test.ts`, `test/imports/consumer.integration.test.ts`, `test/events/events.test.ts` |
| 7 | **Oversized or malformed input** crashes or exhausts a tool | Zod schemas on every input and output (enums, lengths, ranges, formats), JSON-schema validation in the SDK, payload size limits | `test/tenancy/tool-schemas.test.ts`, `test/events/events.test.ts` |
| 8 | **Secret leakage** in git, logs, errors, tool results or the audit log | Secrets live in `.dev.vars` (git-ignored) or Wrangler secrets; the audit log stores ids, tool, result and duration, never arguments or data; errors return recoverable messages, not stack traces | No secrets test: `test/security/security.test.ts` (token passthrough check); review the audit INSERT in `src/security/audit.ts` (no argument column) |
| 9 | **Abuse and cost**: a loop of writes or reads | Per-user write limit (20/min) and inbox/dedup caps in the `UserState` Durable Object; queue retries are bounded with a dead-letter queue | `test/durable/rate-limit.test.ts`, `test/durable/draft.test.ts` |
| 10 | **Passing the user's token to another service** | The server talks to Neon with its own connector role; no tool forwards `Authorization` | `test/security/security.test.ts` ("flags a user token being passed on to another service") |
| 11 | **A forged or replayed Stripe webhook** upgrades a company for free, or a late old event undoes a new one | The signature is verified over the raw body with the webhook secret and a timestamp tolerance; each event id is recorded once; a plan change is applied only when the event is not older than the last applied one | `test/billing/stripe.test.ts`, `test/billing/webhook.test.ts` ("processes the same event only once", "does not let an older event undo a newer one") |
| 12 | **A Checkout session for one company changes another's plan** because metadata or a client field names the other company | The company comes only from the session id stored in Neon when the server created the session; metadata and `client_reference_id` are never read; the pre-tenant lookup returns only `org_id` and the change then runs under forced RLS | `test/billing/webhook.test.ts` ("changes the company that recorded the session, even when metadata names another") |
| 13 | **A member upgrades the company, or the chat/widget bypasses a limit** | `upgrade_plan` requires owner/admin before any Stripe call; the plan gate wraps every tool and reserves units in the company's Durable Object, which serializes parallel calls; the widget can only open a Stripe URL, never take card details | `test/billing/upgrade.test.ts`, `test/billing/gate.test.ts`, `test/workers/company-usage.test.ts` |
| 14 | **One company's plan or usage counts against another** | The usage object is named `org:<orgId>` by the tenant helper; plan rows carry `org_id` under forced RLS; the billing month is UTC | `test/workers/company-usage.test.ts` ("keeps each company in its own object"), `test/billing/gate.test.ts` ("counts each company in its own counter") |

## 5. Secrets and rotation

- `BETTER_AUTH_SECRET`: `npx wrangler secret put BETTER_AUTH_SECRET --env staging` (and `--env production` with a different value), then redeploy. Rotating it signs everyone out of that environment.
- `REQUEST_STATE_SECRET` (32+ random characters): `npx wrangler secret put REQUEST_STATE_SECRET --env staging` (and `--env production`). Rotating it only invalidates confirmations in flight.
- Secrets are per environment and never inherited (see `DEPLOYMENT.md`): a secret set on staging does not exist on production.
- Neon connection strings: held in Hyperdrive, never in the Worker. Rotate the role's password and update the Hyperdrive config.
- `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`: `npx wrangler secret put ... --env staging` (and production), test-mode keys only in this bootcamp. Rotating the webhook secret means updating the endpoint in the Stripe dashboard too.
- `STRIPE_PRICE_PRO` and `STRIPE_PRICE_TEAM`: price ids from the Stripe test dashboard (not secret, but kept with the other Stripe values so one place lists them).
- AI keys follow the same rule: Wrangler secrets, never code or git.

## 6. What this model does not cover

- The host client, its model and the OAuth provider are trusted for what they claim; we still re-check authorization in the database.
- DNS rebinding for webhook URLs cannot be fully checked in a Worker (no DNS), so redirects are never followed and the delivery timeout is short.
- A determined attacker with a valid token and membership can read that company's data; that is the product working, and the audit log records it.
