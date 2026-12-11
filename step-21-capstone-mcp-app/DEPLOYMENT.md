# Deployment: dev, staging and production

This step takes the server from `wrangler dev` to two deployed environments.
The top-level config in `wrangler.jsonc` is local dev; `env.staging` and
`env.production` are separate Workers with their own bindings, secrets and data.
`RELEASE.md` covers what to do on release day, and `TEST-PLAN.md` covers what to
check in each AI app.

## The plan

| | Local dev (top level) | Staging (`env.staging`) | Production (`env.production`) |
| --- | --- | --- | --- |
| Worker | `learn-mcp-step-21` (not deployed) | `learn-mcp-step-21-staging` | `learn-mcp-step-21-production` |
| Who uses it | you, on your machine | you, before a release | real customers |
| Neon | your `step-21` branch | `step-21-staging` branch | `step-21-production` branch |
| D1 auth DB | `learn-mcp-step-21-auth` | `learn-mcp-step-21-staging-auth` | `learn-mcp-step-21-production-auth` |
| KV settings | `learn-mcp-step-21-settings` | `learn-mcp-step-21-staging-settings` | `learn-mcp-step-21-production-settings` |
| Queues | `learn-mcp-step-21-*` | `learn-mcp-step-21-staging-*` | `learn-mcp-step-21-production-*` |
| Secrets | `.dev.vars` (git-ignored) | Wrangler secrets | Wrangler secrets |
| URL | http://localhost:8787 | workers.dev URL | custom domain (or workers.dev) |

Why this separation matters:

- **One environment cannot corrupt another.** Separate databases mean a bad
  migration or a test order in staging never touches a customer's rows, and
  separate queues mean staging cannot consume production's messages (a queue
  has exactly one consumer).
- **You test the same code path you ship.** Staging runs the same Worker code,
  bindings and auth flow as production, only with different resources.
- **You can throw staging away.** Delete its branch and Worker when you are
  done; nothing a customer sees is lost.

## One-time setup

Do these in order, once per environment (staging first, then production). All
commands run in `step-21-capstone-mcp-app/`.

### 1. Neon branches

Create `step-21-staging` and `step-21-production` as branches of your `step-21`
branch in the Neon console (or `neonctl branches create`), then run the
migrations against each with its owner connection string:

```powershell
$env:DATABASE_URL = "<staging branch owner connection string>"
npm run migrate

$env:DATABASE_URL = "<production branch owner connection string>"
npm run migrate
```

Use `npm run migrate:all` instead when you later add a dedicated database for a
company, because it loops over every tenant database.

### 2. Cloudflare resources

Each environment gets its own resources. The commands print an id; paste it
into the matching `TODO` in `wrangler.jsonc`. If the free plan's database limit
is in the way, see `docs/costs-and-cleanup.md`.

```powershell
# KV (settings cache)
npx wrangler kv namespace create learn-mcp-step-21-staging-settings
npx wrangler kv namespace create learn-mcp-step-21-production-settings

# D1 (sign-in and membership)
npx wrangler d1 create learn-mcp-step-21-staging-auth
npx wrangler d1 create learn-mcp-step-21-production-auth

# Hyperdrive: one per Neon branch (shared tier)
npx wrangler hyperdrive create learn-mcp-step-21-staging-shared --connection-string "<staging app_connector string>" --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-21-production-shared --connection-string "<production app_connector string>" --caching-disabled

# Queues (two per environment: imports and its dead-letter queue)
npx wrangler queues create learn-mcp-step-21-staging-inventory-imports
npx wrangler queues create learn-mcp-step-21-staging-inventory-imports-dlq
npx wrangler queues create learn-mcp-step-21-production-inventory-imports
npx wrangler queues create learn-mcp-step-21-production-inventory-imports-dlq
```

The Durable Object (`UserState`) needs no separate creation: each
environment's Worker defines its own when it first deploys. Query caching
stays off on every Hyperdrive config: a cached answer does not see the
per-request company setting and could hand one company another company's rows.

### 3. D1 migrations

```powershell
npm run d1:migrate:staging
npm run d1:migrate:production
```

### 4. Secrets (never in git)

```powershell
# Generate a different value for each environment.
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

npx wrangler secret put BETTER_AUTH_SECRET --env staging
npx wrangler secret put REQUEST_STATE_SECRET --env staging
npx wrangler secret put BETTER_AUTH_SECRET --env production
npx wrangler secret put REQUEST_STATE_SECRET --env production

# Check what is set (names only, never values):
npx wrangler secret list --env staging
```

`wrangler.jsonc` declares both names under `secrets.required`, so a deploy
fails early if one is missing instead of returning a 500 later. `BETTER_AUTH_URL`
is a plain `vars` entry, not a secret: it is the public URL of that environment.

### 5. URL and custom domain

Staging can stay on its `workers.dev` URL. For production, add your domain to
your Cloudflare account, uncomment the `routes` entry in `env.production`, and
set `BETTER_AUTH_URL` to the same URL:

```jsonc
"routes": [{ "pattern": "mcp.yourdomain.com", "custom_domain": true }],
"vars": { "BETTER_AUTH_URL": "https://mcp.yourdomain.com" }
```

Change the URL and the domain together: OAuth redirects and the MCP resource
check compare the URL the client used with `BETTER_AUTH_URL`, so a mismatch
breaks sign-in. You can also add the domain in the dashboard under
**Settings → Domains & Routes**.

### 6. Deploy and verify

```powershell
npm run deploy:staging
# then production:
npm run deploy:production
```

Verify each one before connecting a client:

```powershell
curl https://learn-mcp-step-21-staging.<your-subdomain>.workers.dev/health
# {"ok":true,"step":"20"}
```

Then connect the `/mcp` URL in claude.ai, Claude Desktop and ChatGPT
(`TEST-PLAN.md` walks through it).

## Everyday commands

| Task | Command |
| --- | --- |
| Deploy staging | `npm run deploy:staging` |
| Deploy production | `npm run deploy:production` |
| Check the bundle without deploying | `npm run deploy:check` |
| Apply D1 migrations | `npm run d1:migrate:staging` / `npm run d1:migrate:production` |
| Tail staging logs | `npx wrangler tail --env staging` |
| List production deployments | `npx wrangler deployments list --env production` |
| Roll back | `npx wrangler rollback --env production` |
| Local dev with an environment's vars | `npx wrangler dev --env staging` (reads `.dev.vars.staging`) |

Local `.dev.vars.<environment>` files are git-ignored, and `.dev.vars` is read
only when no environment-specific file exists.

## What lives where (isolation between environments)

- **Data**: one Neon branch per environment, and one D1 database per
  environment. A company's `org_id` is the same across environments only if you
  copy the data; normally staging has its own test companies.
- **State**: each Worker has its own `UserState` Durable Object namespace, its
  own KV namespace and its own queue. Names are environment-prefixed where they
  are global (queues, Hyperdrive).
- **Secrets**: set per environment; rotating one does not touch the other.
- **Logs**: each environment is a separate Worker, so Workers Logs, traces and
  metrics are per environment. Open the right one in the dashboard.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Deploy fails with an unknown KV/D1/Hyperdrive id | the zero placeholder is still there | paste the real id from setup |
| Deploy fails with "queue not found" | the environment's queue was never created | create both (the queue and its DLQ) for that environment |
| Deploy fails with a missing secret | `secrets.required` saw one missing | `npx wrangler secret put <NAME> --env <env>` |
| `/mcp` returns 500 `BETTER_AUTH_SECRET is not configured` | secret set on the wrong environment | repeat with the correct `--env` |
| Sign-in loops after you add a domain | `BETTER_AUTH_URL` and the URL clients use differ | set both to the same URL and redeploy |
| Staging tools see production data | a binding points at the other environment's resource | compare `wrangler.jsonc` env blocks with the dashboard |
| A tool call hangs on background work | the queue is not bound in that environment | check the env block for `queues` |

## Cost and cleanup

Two environments double the Workers, D1, KV, queue and Hyperdrive count (Neon
branches are cheap when idle, but check your plan). `docs/costs-and-cleanup.md`
lists what to delete when you finish the bootcamp; deleting the staging
resources as soon as you have submitted the step is a good habit.
