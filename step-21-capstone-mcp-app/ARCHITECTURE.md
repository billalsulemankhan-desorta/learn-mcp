# Architecture and boundaries

This server is a multi-tenant MCP server on Cloudflare Workers. Most changes
are written by coding agents, so the shape below is the contract: a change
that crosses a boundary is rejected by `scripts/check-architecture.sh` (run it
with `npm run check:architecture`), even when its code "works".

```
client (Claude / ChatGPT)
   │  OAuth token
   ▼
src/index.ts ──────────────► src/auth.ts (Better Auth, D1)
   │  verified claims
   ▼
src/tenant.ts ────────────► resolves company, user, role (manager/staff)
   │  TenantContext
   ▼
src/server.ts ────────────► registers tools, resources, widgets, skills
   │
   ├──► src/db/*  ──────────► Neon (only through forTenant + RLS)
   ├──► src/durable/* ──────► UserState Durable Object (org:user names)
   ├──► src/imports/* ──────► Queues (tenant envelope re-checked)
   ├──► src/skills/* ───────► Skills over MCP (shared + per-company playbook)
   └──► src/dashboard/* ────► block library for the KPI dashboard
```

## The rules

| # | Rule | Why | Enforced by |
| --- | --- | --- | --- |
| 1 | Only `src/db/tenant.ts` sets `app.tenant_id` on a business transaction. | Row-level security trusts that setting; a second place could set the wrong company. | `check-architecture.sh` |
| 2 | Only `src/db/tenant.ts` opens a business transaction (`BEGIN`/`COMMIT`/`ROLLBACK`). `src/db/migrate.ts` may run its own schema transaction; it never serves a request. | A transaction outside the tenant helper could read or write without the company set. | `check-architecture.sh` |
| 3 | Only `src/db/pg.ts` constructs a Postgres client. | One place owns SSL, timeouts and the error listener. | `check-architecture.sh` |
| 4 | `src/tools/`, `src/resources/` and `src/widgets/` never import `pg`. | Tools speak business language, not SQL drivers; they receive `DbConfig`. | `check-architecture.sh` |
| 5 | KV keys, Durable Object names and cache keys start with `org:<orgId>` and are built only by the helpers in `src/tenant.ts` (`tenantKey`, `tenantObjectName`). | One company must never read another's entry through a shared name. | `check-architecture.sh` |
| 6 | No tool input schema has an `orgId`, `userId`, `organizationId`, `company` or `tenant` field. | The company comes from the verified token, never from the model or the user. | `test/tenancy/tool-schemas.test.ts` (a schema shape is not a text pattern) |
| 7 | `src/` never reads `process.env`; only `src/index.ts` and `src/auth.ts` read the secret bindings (`BETTER_AUTH_SECRET`, `REQUEST_STATE_SECRET`). | Secrets arrive as bindings, and only where they are needed. | `check-architecture.sh` |
| 8 | `widgets/` imports only React, `@modelcontextprotocol/ext-apps` and its own files, never server code. | A widget runs in the host's sandbox; server modules must not leak into it. | `check-architecture.sh` |
| 9 | Background handlers (queue) re-resolve the tenant envelope in D1 before acting. | Work can run after a removal or demotion. | review + `test/tenancy/tenant-context.test.ts` |
| 10 | `src/` never imports from `test/` or `scripts/`. | Production code must not depend on its checks. | `check-architecture.sh` |
| 11 | `widgets/` never calls a client-specific global (`window.openai`, …). | A widget must work in Claude and ChatGPT alike; the standard MCP Apps API is the portability contract. | `check-architecture.sh` |
| 12 | The skills source takes the company from the tenant context, never from a skill URI or a tool argument. | A skill URI is client-supplied; only the token says which company's playbook may be read. | review + `test/tenancy/skills.test.ts` |

## What the check cannot catch

The script searches text. It cannot prove a query has a `WHERE org_id` (the
static query test and RLS cover that), that a Zod schema is shaped correctly
(the schema test covers that), that a role check runs before a write, or that
a secret is absent from git history. Those stay review and test jobs.

## Changing a rule

`ARCHITECTURE.md` and the script are the maintainer's. An agent may propose a
rule change, but never change a rule and the code it governs in the same
commit: decide which one is wrong first, then change one.
