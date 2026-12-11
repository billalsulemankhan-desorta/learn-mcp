# Step 17 notes: Testing, evals and observability

Live `/mcp` URL: _TODO after deploy_

## What this step adds

- **Tests in two projects** (`vitest.config.ts`): `test/workers/**` runs inside the Workers runtime with the real bindings (D1, KV, the `UserState` Durable Object, queues, Workflow) through Cloudflare's Vitest plugin; the rest runs in Node, because the Neon integration tests use node-postgres over TCP. Database tests skip when `.dev.vars` has no connection string.
- **Workers-runtime tests**: the Worker entrypoint (`/health`, sign-in page, 401 on `/mcp`), the Durable Object (draft, submit lock, exact write limit, event inbox and dedup), and the MCP surface (tools and widget resources listed, widget-backed tools linked, a DO-backed tool called over MCP).
- **Eval set** (`evals/`): 30 prompts covering all 28 tools plus one no-tool prompt, each with its expected tool, arguments and widget; `npm run evals` runs the choice-only eval from the staging server's `tools/list` through the Claude API and a short read-only run through the MCP connector. `evals/results.md` is the manual pass per client, `evals/results-automated.md` is written by the script.
- **Observability**: every tool call logs one JSON line (`event: "tool_call"`, ids, ok, error type, duration; never arguments or data), runs in an OpenTelemetry span, and is still audited in `sales.audit_log`. Spans also wrap tenant transactions, queue publish/process and Workflow calls. Workers Logs and traces are on in `wrangler.jsonc`; `OBSERVABILITY.md` says where to look.
- **Architecture as a check**: `ARCHITECTURE.md` lists the boundaries, and `scripts/check-architecture.sh` (`npm run check:architecture`) fails a change that crosses one.
- **CI**: `.github/workflows/ci.yml` runs typecheck, tests and the architecture check on every push.
- Two real gaps the new MCP surface test found in the copied code, now fixed in `src/server.ts`: several implemented tools (drafts, imports, reports, semantic search, policy admin) were never registered, and the widget resources were never registered either.

## Manual setup

1. Neon: create the `step-17` branch from step 16's, then `npm run migrate` (no new migration in this step).
2. Copy `.dev.vars.example` to `.dev.vars`; fill in the database URLs, a new `BETTER_AUTH_SECRET` and `REQUEST_STATE_SECRET`; add `ANTHROPIC_API_KEY`, `STAGING_MCP_URL` and `STAGING_MCP_TOKEN` only if you run the evals.
3. Create this step's own resources (the `learn-mcp-step-17-*` KV, D1, two Hyperdrives, four queues and the Workflow), paste their ids into `wrangler.jsonc` (they are zero placeholders here), apply the D1 migrations and set the Worker secrets.
4. Copy `.github/workflows/ci.yml` to the root `.github/workflows/` of your fork: GitHub only runs workflows from there. Add `DATABASE_URL` (and `TEST_CONNECTOR_DATABASE_URL`) as repository secrets to run the integration tests in CI.

Everything that needs a real account or a real database is a placeholder here on purpose: this step was built without Cloudflare credentials or a Neon branch, so the tests below run with local bindings and skip the database suites.

## Testing it

- `npm run typecheck`
- `npm test` (workers project: local bindings; node project: unit tests, plus integration tests if `.dev.vars` exists)
- `npm run check:architecture` (on Windows run it from Git Bash, or put Git's `bin` on PATH; it is a bash script)
- `npm run evals` after deploying staging (costs a little), then the manual pass in claude.ai/Claude Desktop and ChatGPT into `evals/results.md`.

## The architecture check really fails

With a temporary `import { Client } from "pg";` added to `src/tools/list-orders.ts` (then undone), the check printed:

```text
FAIL [tools-no-pg] found outside the allowed files:
       src/tools/list-orders.ts:2:import { Client } from "pg";

1 of 10 architecture rule(s) failed.
```

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
