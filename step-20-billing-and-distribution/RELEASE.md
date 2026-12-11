# Release checklist

A release is: code passes the gates → staging gets it → the eval gate and the
cross-client plan pass → a human approves → production gets a small share of
traffic → the share grows → the numbers stay healthy. `DEPLOYMENT.md` has the
setup; this file is the day-of procedure.

## 1. Versioning

- [ ] Bump `version` in `package.json` (semver): a patch for a fix, a minor
      for a new tool or widget, a major for a change that breaks existing
      connectors or clients.
- [ ] Tag the commit in git: `v1.2.0` (GitHub Desktop: **History**,
      right-click the commit, **Create Tag…**, then **Push origin**). The
      bootcamp's `step-20-done` tag is separate: it marks submission, not a
      release.
- [ ] Note that Cloudflare Versions are their own ids, separate from git tags:
      a deployment's version id is what you roll back to, and the git tag says
      what code it contained. Write the version id into the release notes.
- [ ] If the release changes the D1 or Neon schema, it gets a migration number
      and a note in the changelog. Never edit an already-applied migration.

## 2. Changelog

Keep a `CHANGELOG.md` at the top of the step folder (or your fork root) with one
entry per release. Template:

```markdown
## [1.2.0] - 2026-12-09

### Added
- `get_import_status` shows the dead-letter reason.

### Changed
- `list_orders` page size drops to 25 to keep payloads small.

### Fixed
- Staging queues no longer consume production messages (per-environment names).

### Migration notes
- D1: `0004_...sql` (run `npm run d1:migrate:production` before deploy).
- Rollback: code-only; the migration is backward compatible.
```

- [ ] Every user-visible change is listed (tool added, renamed or removed,
      widget changed, auth changed, schema changed).
- [ ] Migration and rollback notes are filled in when they apply.

## 3. Before staging

- [ ] `npm run typecheck`, `npm test` and `npm run check:architecture` pass
      locally.
- [ ] The cross-tenant suite passed against a real database (set
      `DATABASE_URL` to the staging branch owner string).
- [ ] `.dev.vars` and `.dev.vars.<env>` are not staged (only
      `.dev.vars.example` is committed).
- [ ] The changelog entry is written and the version is bumped.
- [ ] You know the **rollback target**: the production version id currently
      serving traffic (`npx wrangler deployments status --env production`).

## 4. Staging

- [ ] Push to `main`. CI runs the tests, then deploys staging
      (`.github/workflows/ci.yml`).
- [ ] The eval gate (`npm run evals` with `EVAL_MIN_PASS_RATE`) passes against
      staging. If the pass rate dropped, stop and read
      `evals/results-automated.md`: fix the tool descriptions, don't lower the bar
      quietly.
- [ ] Run `TEST-PLAN.md` against staging in all three clients and record it in
      `evals/results.md`.
- [ ] Apply any D1 migration to staging first (`npm run d1:migrate:staging`) and
      run the Neon migration on the staging branch.
- [ ] `/health` on staging answers, and the staging logs show no new errors.

## 5. Production

The GitHub Environment `production` has required reviewers, so this job waits
for a person.

- [ ] Approve the `deploy-production` job in GitHub Actions (the approval is
      the release decision).
- [ ] The workflow applies the D1 migration and deploys production.
- [ ] `/health` on production answers `{"ok":true,"step":"20"}`.
- [ ] One smoke test per client against production: sign in, call one read-only
      tool, open one widget.

### Gradual rollout

`wrangler deploy` sends 100% of traffic to the new version. To watch a version
before that, upload it and split traffic by hand (the dashboard has the same
control):

```powershell
# Upload the code as a new version without sending it traffic.
npx wrangler versions upload --env production --tag v1.2.0

npx wrangler versions list --env production
# Split: new version 10%, the previous one the rest.
npx wrangler versions deploy <new-version-id>@10 <old-version-id>@90 --env production
# Healthy after the watch window? Grow the share.
npx wrangler versions deploy <new-version-id>@50 <old-version-id>@50 --env production
npx wrangler versions deploy <new-version-id>@100 --env production
```

- [ ] 10% for at least 15 minutes, then 50%, then 100%, checking the signals
      below at each step.
- [ ] Remember that both versions share the same D1, Neon branches, KV and
      Durable Objects. A schema change must work for the old and the new code
      at the same time (expand now, contract in a later release).

## 6. What to watch after each release

For the first 15 minutes, then an hour, then the next day. `OBSERVABILITY.md`
says where each number lives.

| Signal | Where | Unhealthy looks like |
| --- | --- | --- |
| Error rate | Workers **Metrics**, per environment | a jump against the previous hour |
| Tool failures | Workers Logs, filter `"ok":false` | a new `errorType` or one tool failing |
| Latency | Traces (`mcp.tool`, `db.transaction`) | a slow tool with slow DB spans |
| 401/403 | Logs and auth responses | a spike after an auth or URL change |
| Queue backlog and DLQ | Queues dashboard | a growing backlog or DLQ messages |
| Workflow failures | Workflows dashboard | failed `SalesReportWorkflow` instances |
| D1/Neon errors | Logs, Neon dashboard | connection or migration errors |
| AI embedding errors | Logs (`AI` binding) | semantic search failing |
| Eval pass rate | `evals/results-automated.md` | a drop against the last run |
| Cost | Cloudflare and Anthropic dashboards | a sudden spend jump |

- [ ] No new `errorType` after the watch window.
- [ ] The four tenant-isolation checks in `TEST-PLAN.md` pass on production with
      two accounts.
- [ ] Logs contain no arguments, emails or row contents.

## 7. Rollback

Roll back when customers are affected and the fix is not obvious within minutes.

```powershell
# Back to the previous deployment (or pass a version id).
npx wrangler rollback --env production

# Or deploy a specific known-good version at 100%.
npx wrangler versions deploy <good-version-id>@100 --env production

# Confirm what is live now.
npx wrangler deployments status --env production
```

- [ ] The code rollback is done.
- [ ] **The database is not rolled back by this.** A D1 or Neon migration stays
      applied. That is why migrations are written to be backward compatible
      (add a column, backfill, switch reads, drop later); if a migration is not,
      the rollback plan includes a forward fix, not a restore.
- [ ] Queues may still hold messages produced by the bad version. Check the
      backlog and the DLQ; a consumer that re-checks the tenant envelope is
      safe.
- [ ] Write down what happened, which version was live, what you rolled back
      to and what you will fix, in the changelog entry or the release notes.
- [ ] Re-run the eval gate and the cross-client plan after the fix.

## 8. Practice rollback (do this once on staging)

1. `npx wrangler deployments status --env staging` and write down the current
   version id.
2. Make a small, harmless change (for example, reword one tool description),
   then `npm run deploy:staging`.
3. Confirm the change is live (call the tool and read the description, or
   `npx wrangler deployments list --env staging`).
4. `npx wrangler rollback --env staging`.
5. Confirm the version id is the one from step 1 and the change is gone.
6. Write what you saw in `NOTES.md`: how long it took, what the dashboard showed
   and what you would do differently in production.
