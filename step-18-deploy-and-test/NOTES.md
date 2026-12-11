# Step 18 notes: Deploying and testing on claude.ai, Claude Desktop and ChatGPT

Live `/mcp` URL: _TODO after deploy_ (staging: _TODO_; production: _TODO_)

## What this step adds

- **Environments** (`wrangler.jsonc`): the top-level config is local dev, and
  `env.staging` and `env.production` deploy as `learn-mcp-step-18-staging` and
  `learn-mcp-step-18-production`. Bindings are not inherited by environments, so
  each block repeats the KV, D1, two Hyperdrive configs, the `UserState`
  Durable Object, the four queues, the sales-report Workflow and the `AI`
  binding, all with their own resource names and zero-placeholder ids.
- **Per-environment npm scripts**: `deploy:staging`, `deploy:production`,
  `deploy:check` (dry run) and `d1:migrate:staging` / `d1:migrate:production`.
- **Per-environment queue names**, which exposed a real bug in the copied code:
  the queue handler compared the whole queue name (`learn-mcp-step-18-events`),
  so a staging event message would have gone to the import processor. It now
  matches the stable suffix (`-events`, `-events-dlq`, `-order-imports-dlq`) and
  the comment says why.
- **CI/CD** (`.github/workflows/ci.yml`): every push runs typecheck, tests and
  the architecture check; a push to `main` deploys staging; the eval gate runs
  `npm run evals` against staging with `ANTHROPIC_API_KEY` and blocks when the
  pass rate drops below `EVAL_MIN_PASS_RATE`; production waits for a manual
  approval through the GitHub Environment `production`.
- **Eval gate** (`scripts/evals.ts`): `EVAL_MIN_PASS_RATE` (0-1, default 1)
  turns the eval run into a pass/fail gate, and the rate is written to
  `evals/results-automated.md` for the record.
- **Docs**: `DEPLOYMENT.md` (environments, resources, secrets, custom domain,
  verification, troubleshooting), `TEST-PLAN.md` (the manual cross-client plan
  for every tool and widget) and `RELEASE.md` (versioning, changelog, gradual
  rollout, rollback, what to watch, a practice rollback).
- The `/health` endpoint now reports `step: "18"`, and the Worker entry test
  checks it.

## Manual setup

Real Cloudflare and Neon resources are placeholders here on purpose (this step
was built without credentials):

1. Neon: create `step-18-staging` and `step-18-production` branches from your
   `step-18` branch, then run `npm run migrate` with each branch's owner string.
2. Create the per-environment resources (KV, D1, two Hyperdrive configs, four
   queues) with the commands in `DEPLOYMENT.md`, and paste the ids into
   `wrangler.jsonc` (they are zero placeholders).
3. Apply the D1 migrations, set `BETTER_AUTH_SECRET` and `REQUEST_STATE_SECRET`
   for each environment with `--env`, and set `BETTER_AUTH_URL` to each URL.
4. Copy `.github/workflows/ci.yml` to the root `.github/workflows/` of your fork
   (GitHub only runs workflows from there) and add the secrets and variables it
   lists at the top.
5. Deploy both environments, connect the clients, run `TEST-PLAN.md`, and
   commit `claude.png` and `chatgpt.png`.
6. For a custom domain, add the `routes` entry and change `BETTER_AUTH_URL` in
   the same commit.

Deploying, the practice rollback and the client screenshots are the learner's job: no deploy
was run while building this step.

## Testing it

- `npm run typecheck`
- `npm test` (workers project: local bindings; node project: unit tests, plus
  integration tests if `.dev.vars` exists)
- `npm run check:architecture` (on Windows run it from Git Bash, or put Git's
  `bin` on PATH; it is a bash script)
- `npm run deploy:check` (bundles both environments' config without deploying;
  needs no Cloudflare account for the top-level check)
- After deploying staging: `npm run evals` (costs a little), then `TEST-PLAN.md`
  in claude.ai, Claude Desktop and ChatGPT, recorded in `evals/results.md`.
- The practice rollback in `RELEASE.md` section 8, on staging.

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
