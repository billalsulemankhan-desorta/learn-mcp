# Security model for the Stockroom Inventory MCP server

This is the threat model for the capstone server. It lists what we protect,
who might attack it, where the entry points are, and each risk with its fix and
the test that proves it.

## 1. What we protect (assets)

- **Business data**: each company's products, stock movements, suppliers,
  purchase orders, settings, imports and audit log, in Neon.
- **Identity and membership**: who a user is, which company they belong to and
  their role, in D1.
- **Auth material**: the `BETTER_AUTH_SECRET`, the `REQUEST_STATE_SECRET`,
  Neon credentials and OAuth tokens.
- **The ability to write**: receiving stock, raising or approving purchase
  orders and changing costs all change records and the company's money.
- **Availability and cost**: Workers, Queues, Durable Objects and Neon all bill.

## 2. Who might attack (attackers)

- A **malicious or careless member** of one company, trying to reach another
  company's data or to exceed their role.
- A **removed or demoted user** whose token is still valid, or whose import
  is still running.
- A **holder of a stolen token** issued for a different app or server.
- **Content** the model reads: an imported supplier note, a product name, a
  company-written playbook or PO note carrying instructions.
- A **buggy or compromised client** that replies with a changed or replayed
  confirmation.
- **Automated abuse** that runs up cost or spams writes.

## 3. Entry points

- `POST /mcp` (tool calls, resources, skills), behind OAuth.
- The OAuth and Better Auth routes under `/api/auth/*`, plus the sign-in,
  consent and invitation pages.
- The queue consumer (supplier price lists, stock counts) and the `UserState`
  Durable Object.
- Widgets rendered in the host iframe, and skills served as resources.
- Anything the model can be tricked into calling: every tool is an entry point.

## 4. Risks, ranked, with fixes and proof

| # | Risk | Fix | Test that proves it |
|---|------|-----|---------------------|
| 1 | **Cross-company data access** through a guessed PO id, an injected company name or a shared cache | The company comes only from the verified token (`resolveTenantContext`); no tool takes an org or user id; every row carries `org_id` with forced RLS; KV, DO and cache keys start with `org:<orgId>`; D1 membership is re-read per request | `test/tenancy/cross-tenant.integration.test.ts`, `test/tenant-isolation.integration.test.ts`, `test/tenancy/tenant-context.test.ts`, `test/tenancy/kv-isolation.test.ts` |
| 2 | **A token for another server or an expired token** is replayed here | The SDK's auth guard checks the resource; a second explicit check (`tokenProblems`) refuses a wrong audience, missing/expired `exp` or untrusted issuer, with 401 | `test/security/security.test.ts` ("refuses a token issued for another server", "refuses an expired token...", "refuses a token from an untrusted issuer") |
| 3 | **Prompt injection** from database text, CSV rows, supplier or order notes, or the playbook turns a read into a write | Untrusted text is marked and capped before it reaches the model (`untrusted()`); all SQL is fixed and parameterized (the model never supplies SQL); writes only happen through Zod-validated tools; company-written playbook text is quoted as data; widgets use React, which escapes text (no `dangerouslySetInnerHTML` anywhere) | `test/security/security.test.ts` ("keeps an injected instruction as data, not as a new sentence", "marks data and strips control characters"), `test/tenancy/skills.test.ts`, `test/tenancy/tool-schemas.test.ts` |
| 4 | **Over-powerful tools**: staff change costs, approve orders or change settings | Least privilege by role (`scopesForRole`, `isManager`), checked per tool before any DB access (`requireScope` or an explicit manager check), plus admin checks in the database-backed tools | `test/security/security.test.ts` ("gives staff read and write, but not approvals or admin", "refuses with a clear 403-style message"), `test/tenancy/admin-tools.test.ts` |
| 5 | **A destructive action runs without approval, or a confirmation is replayed** | `cancel_purchase_order` returns `input_required` with a form elicitation; `requestState` is sealed by the SDK codec (HMAC-SHA256, expiry) bound to company and user, and the signed payload holds the tool and an argument hash; a two-call fallback (`previewOnly` then `confirmationToken`) covers clients without elicitation | `test/security/security.test.ts` ("refuses a token replayed by a user from another company", "refuses a tampered token", "refuses an expired token", "refuses a token whose payload no longer matches the call") |
| 6 | **Stale authority**: a removed or demoted user's background import still acts | Every queue message carries the tenant envelope and re-checks membership and role in D1 before writing; a price list also requires a manager; a failed check marks the import refused and records why | `test/tenancy/tenant-context.test.ts`, `test/imports/consumer.integration.test.ts` |
| 7 | **Oversized or malformed input** crashes or exhausts a tool | Zod schemas on every input and output (enums, lengths, ranges, formats), JSON-schema validation in the SDK, CSV size and row limits | `test/tenancy/tool-schemas.test.ts`, `test/imports/csv.test.ts` |
| 8 | **Secret leakage** in git, logs, errors, tool results or the audit log | Secrets live in `.dev.vars` (git-ignored) or Wrangler secrets; the audit log stores ids, tool, result and duration, never arguments or data; errors return recoverable messages, not stack traces | No secrets test: `test/security/security.test.ts` (token passthrough check); review the audit INSERT in `src/security/audit.ts` (no argument column) |
| 9 | **Abuse and cost**: a loop of writes or reads | Per-user write limit (20/min) counted exactly in the `UserState` Durable Object; the CSV import is bounded (20 KB, 200 rows) and retried at most 3 times with a dead-letter queue; there is no billing surface to abuse | `test/durable/rate-limit.test.ts`, `test/durable/draft.test.ts`, `test/workers/user-state.test.ts` |
| 10 | **Passing the user's token to another service** | The server talks to Neon with its own connector role; no tool forwards `Authorization` | `test/security/security.test.ts` ("flags a user token being passed on to another service") |
| 11 | **A stock write that goes below zero or silently loses a row** | The ledger refuses a negative result with the current level; imports write each row once through the idempotency ledger and a savepoint | `test/imports/consumer.integration.test.ts`, `test/durable/draft.test.ts` |
| 12 | **One user's draft or rate limit leaks to another** | The Durable Object is named `org:<orgId>:user:<userId>` by the tenant helper, never from tool input | `test/workers/user-state.test.ts` ("keeps one user's draft out of another user's object") |

## 5. Secrets and rotation

- `BETTER_AUTH_SECRET`: `npx wrangler secret put BETTER_AUTH_SECRET --env staging` (and `--env production` with a different value), then redeploy. Rotating it signs everyone out of that environment.
- `REQUEST_STATE_SECRET` (32+ random characters): `npx wrangler secret put REQUEST_STATE_SECRET --env staging` (and `--env production`). Rotating it only invalidates confirmations in flight.
- Secrets are per environment and never inherited (see `DEPLOYMENT.md`): a secret set on staging does not exist on production.
- Neon connection strings: held in Hyperdrive, never in the Worker. Rotate the role's password and update the Hyperdrive config.
- AI provider keys (the client's Claude/ChatGPT subscription) never reach this server: it does not call a model.

## 6. What this model does not cover

- The host client, its model and the OAuth provider are trusted for what they claim; we still re-check authorization in the database.
- A determined attacker with a valid token and membership can read that company's data; that is the product working, and the audit log records it.
- CSV text passes through the model's context; it is capped and marked, and the import validates each row, but a malicious CSV is still untrusted input (the savepoint and fixed SQL are the defence).
