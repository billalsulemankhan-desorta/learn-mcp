# Distribution: listing the Stockroom connector

This is the submission pack for the server you built in this step: the directory
checklists, the drafts reviewers ask for (privacy policy, terms, test account),
the screenshots to take, and what is still missing. It is a working document -
you do **not** have to submit anywhere to finish the step, but a submission
would start from here.

Two directories matter:

- **Claude's Connectors Directory** (claude.ai and Claude Desktop), the primary
  target of this bootcamp.
- **ChatGPT's plugin directory** (formerly the app directory), where the same
  MCP server is added as a plugin.

Every client's rules change; the links in the step README are the source of
truth. Where a rule is a client decision rather than a server feature, it is
marked **[ ] to confirm**, not assumed.

## 1. The listing basics

| Field | Value to submit | Where it lives |
| --- | --- | --- |
| Name | Stockroom Sales Assistant | `src/server.ts` (`name: "learn-mcp-step-20"` is the Worker; the product name is Stockroom) |
| Tagline | Sales answers and reports for your company's own data | DISTRIBUTION.md |
| Description | A multi-company MCP server for distributors: ask about orders, products, customers and policies; create orders; import CSVs; run durable reports; every answer is scoped to the caller's company. | DISTRIBUTION.md |
| Categories | Business / Sales / Data | submission form |
| Website | `https://<your-domain>` | the deployment's URL |
| `/mcp` endpoint | `https://<your-worker-url>/mcp` | `wrangler.jsonc` |
| Privacy policy | `https://<your-domain>/privacy` (draft below) | you host it |
| Terms | `https://<your-domain>/terms` (draft below) | you host it |
| Support | `support@<your-domain>` (a real inbox) | you create it |
| Logo / icon | 512×512 PNG, transparent background | you create it |

## 2. Plans, limits and what each directory may show

The plans are designed around the work the server does, not around seats, so the
limit is in **tool-call units** (a cheap read is 1, a year-end report is 25):

| Plan | Monthly units | Price (test) | Meant for |
| --- | --- | --- | --- |
| Free | 50 | $0 | trying the server, one small team |
| Pro | 1,000 | $29/month | one growing sales team |
| Team | 5,000 | $99/month | a whole company, many users |

Why this covers the costs: Workers (paid plan), Neon, Queues, Workflows and AI
calls all bill per use, so the heavy tools cost more units (`TOOL_COSTS` in
`src/billing/plans.ts`). A company that runs reports all day reaches its limit
before it costs you more than its plan. The limits are per **company** (one
Durable Object named `org:<orgId>`), shared by its members.

How the pieces enforce it:

- `src/billing/gate.ts` wraps every tool: it reads the plan from Neon and
  reserves the call's units in the company's Durable Object. No tool, no widget
  and no model decision is trusted to enforce payment.
- `get_my_plan` and `upgrade_plan` are never metered, so a company at its limit
  can still see its plan and pay.
- Payment happens only on Stripe Checkout, reached by a URL-mode elicitation
  (or a plain link when the client has no elicitation). The chat never sees a
  card number.
- The plan changes only from a signed Stripe webhook, never from the tool that
  started Checkout.

**ChatGPT setting.** OpenAI's plugin guidelines (section 5.1, Commerce and
monetization) do not allow a listed plugin to sell or promote a subscription
inside it. So a ChatGPT listing runs with `UPGRADE_LINKS=off` in `wrangler.jsonc`:
the plan limits still apply, but `get_my_plan` shows no plan promotion, no
upgrade link and no checkout. Claude's listing can keep them.

## 3. Claude Connectors Directory checklist

From the vendored `build-mcp-app` directory checklist and Claude's submission
pages. `[x]` is provided by this repo; `[ ]` is yours to do before submitting.

| Area | Requirement | Status |
| --- | --- | --- |
| Auth | OAuth (CIMD preferred, DCR as fallback) or none - never a static bearer token | [x] Better Auth OAuth with the MCP provider; CIMD is registered (`@better-auth/cimd`) |
| Auth | The consent page names the client and the scopes | [x] `src/pages.ts` |
| Transport | Remote HTTPS, Streamable HTTP at `/mcp` | [x] `wrangler.jsonc` |
| Tools | Names ≤ 64 characters, snake case | [x] |
| Tools | Every tool has a description written for the model | [x] `test/tenancy/tool-schemas.test.ts` |
| Tools | Annotations: `readOnlyHint` for reads, `destructiveHint`/`idempotentHint` for writes, `openWorldHint` for external calls | [x] set per tool; add `annotations.title` if a reviewer asks for it |
| Tools | Errors are readable and recoverable (no stack traces) | [x] |
| Widgets | Inline height ≤ 500px, no nested scroll, 44pt targets, WCAG-AA contrast in both themes | [x] the widgets are small cards; **[ ] verify on a device** |
| Widgets | Transparent background, `color-scheme: light dark`, host CSS tokens | [x] `scripts/build-widgets.mjs`, `widgets/shared.tsx` |
| Widgets | External links use `app.openLink` | [x] `widgets/my-plan.tsx` |
| Widgets | Allowed link URIs declared (Stripe's Checkout origin) | [ ] add `https://checkout.stripe.com` in the connector's link settings |
| Data | Per-company isolation (a listing reviewer will test two accounts) | [x] forced RLS, per-company DO, tenant-scoped keys |
| Data | Rate limits and abuse protection documented | [x] per-user write limit (20/min) + per-company monthly units |
| Ops | Health endpoint and a status page | [x] `/health`; [ ] a status page is optional |
| Legal | Privacy policy at a public URL | [ ] host the draft in section 5 |
| Legal | Terms at a public URL | [ ] host the draft in section 6 |
| Support | A monitored contact address | [ ] create one |
| Review | A test account with instructions | [ ] section 7, shared privately with the reviewer |
| Review | 3-5 screenshots, ≥ 1000px wide, only the app response | [ ] section 8 |
| Review | Domain verification for the connector's domain | [ ] verify the domain you submit |
| Review | Submission through Claude's form | [ ] see the step README's links |

## 4. ChatGPT plugin directory checklist

ChatGPT accepts a plugin built on your MCP server (Plugins, formerly developer
mode). The same server URL works; the differences are the rules:

| Area | Requirement | Status |
| --- | --- | --- |
| Connection | Remote MCP server over HTTPS with OAuth | [x] the same `/mcp` endpoint |
| Commerce | No selling, promoting or linking to a subscription inside the plugin (guidelines 5.1) | [x] set `UPGRADE_LINKS=off`; limits still apply |
| Data | No card data ever enters the plugin | [x] payment is on Stripe's page |
| Tools | Clear descriptions, no tool that reaches outside the user's company | [x] |
| Legal | Privacy policy and terms URLs | [ ] the same drafts, hosted |
| Review | Test account and instructions | [ ] section 7 |
| Review | Screenshots | [ ] section 8 |
| Review | Submission through OpenAI's plugin flow | [ ] see the step README's links |

## 5. Privacy policy (draft - review before publishing)

> **Stockroom Sales Assistant - Privacy Policy**
>
> **Who we are.** Stockroom ("we") provides the Sales Assistant connector for
> companies that use it. Contact: `support@<your-domain>`.
>
> **What we collect.**
> - **Account data:** your name, email address and company membership, from the
>   OAuth sign-in you complete with this server (stored in Cloudflare D1).
> - **Company data:** the orders, customers, products, settings, documents,
>   imports, reports and audit entries your company sends or creates while using
>   the connector (stored in Neon Postgres).
> - **Usage data:** a monthly count of tool-call units per company, held in a
>   Cloudflare Durable Object, and an audit log of tool name, user, company,
>   success and duration - never the arguments or row contents.
> - **Billing data:** your company's plan, subscription status and Stripe
>   customer/subscription ids. Card details are collected by Stripe, never by
>   us, and we never see them.
>
> **Where it is processed.** Cloudflare (Workers, Durable Objects, Queues,
> Workflows, KV, D1), Neon (Postgres database), and Stripe (payments). Each is a
> sub-processor for that purpose.
>
> **Why.** To answer your requests, keep companies isolated, meter the plan you
> bought, and support you.
>
> **Retention.** Account data while your account exists; company data until
> your company deletes it (or 30 days after account closure); audit and billing
> records for the period the law requires; usage counters for 13 months.
>
> **Your choices.** Ask us to export or delete your data at
> `support@<your-domain>`. Deleting data may end your ability to use the
> connector. You can disconnect the connector from your AI app at any time.
>
> **Sharing.** We do not sell personal data. We share it with the
> sub-processors above and when the law requires it.
>
> **Security.** Companies are isolated with row-level security, per-company
> counters and least-privilege database roles; secrets are stored as encrypted
> Worker secrets.
>
> **Changes.** We will post a new version here with its date.
>
> Last updated: `<date>`.

## 6. Terms of service (draft - review before publishing)

> **Stockroom Sales Assistant - Terms of Service**
>
> **The service.** The connector lets users of an AI app query and change their
> company's sales data. It is provided as-is for the plans on our pricing page.
>
> **Accounts and plans.** A company buys a plan (Free, Pro or Team) through
> Stripe. Usage limits are per company and month (UTC). A plan renews until
> cancelled; cancellation takes effect at the end of the paid period, and the
> company drops to the Free limits.
>
> **Acceptable use.** Do not attempt to reach another company's data, bypass the
> usage limits, or use the connector to break the law. We may suspend an account
> that does.
>
> **Your data.** Your company owns its business data. You grant us permission
> to process it to run the connector, as described in the privacy policy.
>
> **Availability.** We aim to keep the service running but do not promise
> uninterrupted availability. Planned maintenance and the AI host's own outages
> can interrupt it.
>
> **Liability.** To the extent the law allows, our liability is limited to the
> fees you paid in the last three months. `<Have a lawyer review this.>`
>
> **Governing law.** `<your jurisdiction>`.
>
> Last updated: `<date>`.

## 7. Test account plan for reviewers

Reviewers need accounts they can open themselves. Create these on **staging**
(never production) and share the credentials only through the submission form,
never in this repo:

| Account | Company | Role | Plan | Used for |
| --- | --- | --- | --- | --- |
| `reviewer-owner@<your-domain>` | Review Co A | owner | Free | seeing `get_my_plan`, hitting the limit, starting an upgrade |
| `reviewer-member@<your-domain>` | Review Co A | member | Free | the 403 on `upgrade_plan` and admin tools |
| `reviewer-other@<your-domain>` | Review Co B | owner | Pro | proving two companies never see each other's data |

Seed each company with a few orders, products and customers, and write a short
page for the reviewer: the `/mcp` URL, the three logins, what to try, and the
expected result (including the Stripe test card `4242 4242 4242 4242` if they
want to complete a test purchase).

## 8. Screenshots to take

Each directory wants real screenshots of the app response, cropped (no prompt
text, no personal data). Save the two required ones in this step folder as
`claude.png` and `chatgpt.png`, and take the rest for the submission pack:

1. **A limit being reached** in Claude: the clear error with the upgrade link.
2. **`get_my_plan` after a test-mode upgrade** in Claude: the plan widget with
   Pro and the usage bar.
3. **The same plan widget** in ChatGPT with `UPGRADE_LINKS=off`: limits show,
   no upgrade link.
4. **Stripe Checkout** (test mode) open from the chat's link, showing it is
   Stripe's page, not a form in the chat.
5. **A report confirmation** on the free plan: the form stating the cost in
   units.

## 9. Still missing before you could submit

- [ ] Deploy staging and production, and set `BETTER_AUTH_URL` to the real URL.
- [ ] Create the Stripe test products and prices, and set the four Stripe secrets.
- [ ] Add the Stripe webhook endpoint and set `STRIPE_WEBHOOK_SECRET`.
- [ ] Own a domain, verify it with each directory, and host the privacy policy
      and terms.
- [ ] Create a support inbox, a logo and the screenshots above.
- [ ] Create the reviewer test accounts on staging.
- [ ] Decide `UPGRADE_LINKS` per listing (on for Claude, off for ChatGPT).
- [ ] Run the cross-client test plan (`TEST-PLAN.md`) and record the results.

## 10. Public listing or custom connector?

- **Public listing** when the server is the product: many companies, self-serve sign-up, a plan for each, and you want users to find it without talking to you. It costs the review material above and a public support burden.
- **Custom connector** when the server is built for one client: one company, one contract, invoiced directly. Share the `/mcp` URL privately (with OAuth), skip the directory, and keep the plan check if you still want usage limits. This is how most FDE engagements start.

The same code serves both: a custom connector is the same Worker with one
tenant and `UPGRADE_LINKS=off`.
