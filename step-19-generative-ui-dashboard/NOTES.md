# Step 19 notes: Generative UI: An Intent-Driven Sales Dashboard

Live `/mcp` URL: _TODO after deploy_ 

## What this step adds

- **A widget library** (`widgets/blocks.tsx`): one component per block kind -
  KPI card, table, chart, form and report - plus `BlockList`, which renders any
  combination. Every widget in the step uses it, so the look and the host
  theming are consistent. The props mirror `src/dashboard/blocks.ts`; the two
  files are separate on purpose because a widget may not import server code
  (ARCHITECTURE.md rule 8).
- **Seven ui:// resources** (`src/widgets/resources.ts`, URIs in
  `src/widgets/uris.ts`): the dashboard, the orders table, the sales chart, the
  order form, the draft order, the import status and the sales report.
- **An intent catalog** (`src/dashboard/intents.ts`): eleven example intents -
  the ten from the step brief plus the report status - each mapped to the
  tool(s), widget(s), block kinds and skill that answer it. The tool
  description, the skill, the eval set and the tests all read the same catalog.
- **`get_sales_dashboard`** (`src/tools/sales-dashboard.ts`): one read-only,
  intent-driven tool instead of seven near-identical ones. The intent picks
  the fixed, tenant-scoped Neon queries; the result is a small set of blocks
  the dashboard widget renders, with a compact text fallback.
- **Widget links on the tools that already had the data**: `add_to_draft` and
  `view_draft` render the draft order, `get_import_status` renders the import
  status, and `get_report_status` renders the sales report.
- **A dashboard eval** (`evals/dashboard.json`, `scripts/eval-dashboard.ts`,
  `npm run evals:dashboard`): 20 realistic prompts with the expected tool,
  intent and widget. It checks the set offline, checks the deployed surface
  when staging is configured, runs the model-choice pass when an API key is
  present, and always writes `evals/dashboard-results.md` with empty manual
  columns for Claude and ChatGPT.
- **Tests**: the block builders and the intent/eval catalogs in
  `test/dashboard/`, and the served dashboard surface (widgets, links, intent
  enum, eval set) in `test/workers/dashboard-surface.test.ts`.
- The `/health` endpoint now reports `step: "19"`, and the Worker entry test
  checks it.

## Manual setup

Real Cloudflare and Neon resources are placeholders here on purpose (this step
was built without credentials):

1. The copied `wrangler.jsonc` keeps zero-placeholder ids and the TODO
   comments. Create this step's own KV namespace, D1 auth database, two
   Hyperdrive configs and the queues (see `DEPLOYMENT.md`), or reuse the ones
   from your fork if you are doing the steps in one account.
2. Create the `step-19` Neon branch from your `step-18` branch and run
   `npm run migrate` with its owner connection string. Copy `.dev.vars.example`
   to `.dev.vars` and fill in your values.
3. Copy `.github/workflows/ci.yml` to the root `.github/workflows/` of your fork
   if you want CI to run this step.
4. Deploy, then take the two screenshots: `claude.png` and `chatgpt.png`, each
   showing two different intents producing two different dashboard widgets.
   Deploying and the client screenshots are the learner's job: no deploy was run
   while building this step.

## Testing it

- `npm run typecheck`
- `npm test` (workers project: local bindings; node project: unit tests, plus
  integration tests if `.dev.vars` exists)
- `npm run check:architecture` (on Windows run it from Git Bash, or put Git's
  `bin` on PATH; it is a bash script)
- `npm run evals:dashboard` (offline by default; add the staging URL and token
  for the deployed check, and an Anthropic key for the model-choice pass)
- After deploying staging: the dashboard prompts in `TEST-PLAN.md`, in
  claude.ai, Claude Desktop and ChatGPT, recorded in `evals/dashboard-results.md`.

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
