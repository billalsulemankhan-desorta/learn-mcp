https://learn-mcp-step-13.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 13 Notes

## What was built
- Copied step 12 into `step-13-cloudflare-workflows/` and reconfigured it as `learn-mcp-step-13` with its own resources: D1 `learn-mcp-step-13-auth`, KV `learn-mcp-step-13-settings`, queues `learn-mcp-step-13-order-imports` and its DLQ.
- `SalesReportWorkflow` (`src/workflows/sales-report.ts`), bound as `SALES_REPORT`, with steps:
  1. mark the report running,
  2. read and summarize a year of orders (retried),
  3. save the summary and wait for approval,
  4. publish or refuse after re-checking authority.
- `sales.reports` (`db/migrations/0011_reports.sql`) under forced RLS.
- Tools: `start_sales_report` (returns the run/report id at once), `get_report_status` (Workflow status, error, summary) and admin-only `approve_report` (sends the `report-approved` event).
- The Workflow waits with `step.waitForEvent` (24 h timeout, no CPU while waiting). The publish step re-reads D1: the approver must still be an admin and the starter still a member, or the report is marked refused with a reason.

## Why each step is safe to retry
- "mark running" and "save summary" are single UPDATEs: running them twice leaves the same row.
- The summary step only reads; its result is saved, so a retry recomputes the same summary.
- "publish" is guarded by the authority re-check and writes one status; a retry after a successful publish sees the same data and writes the same status.
- The report row is keyed by `(org_id, report_id)` and the Workflow instance id is the report id, so a run cannot create a second report.

## How to run (PowerShell)
Same database and Hyperdrive setup as step 07 (see that step's NOTES):

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-13-cloudflare-workflows"
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars
npm install
npm run migrate
$env:TENANT_DATABASE_URLS = '["<enterprise OWNER connection string>"]'
npm run migrate:all
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
```

## Prompts to try (Claude / ChatGPT)
- "Start a year-end sales report for 2025." (you get a report id)
- "Check the status of that report until it finishes."
- As an admin: "Approve the report."
- As a member: "Approve the report." (refused with 403)
- "Ask for another company's report id." (same not-found message)

## Where to watch runs
Cloudflare dashboard -> Workers & Pages -> learn-mcp-step-13 -> Workflows -> `SalesReportWorkflow`: each instance shows its status, current step, retries and output. Queue activity is under Queues.

## Testing a failed step's retry
Temporarily make the summary step throw (for example point `DATABASE_URL` at a closed port for one run), then watch the Workflow retry the step up to three times in the dashboard; revert afterwards.

## Remaining checklist items (yours)
- [ ] Fork synced with the bootcamp repo
- [ ] All code pushed to your fork
- [ ] Hyperdrive ids pasted into `wrangler.jsonc` and the Worker deployed
- [ ] Works in claude.ai/Claude Desktop and ChatGPT
- [ ] Screenshots `claude.png` and `chatgpt.png` - none in this folder yet
- [ ] Tag `step-13-done` pushed
- [ ] Submission form filled for this step

## Reflection
- [Reflection line 1 - fill in your own takeaway]
- [Reflection line 2 - what was hard and how you got past it]
- [Reflection line 3 - what you will learn next on your own]
