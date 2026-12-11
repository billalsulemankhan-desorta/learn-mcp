# Observability: where to look when something breaks

This server emits three kinds of evidence, and each answers a different
question. Nothing here contains tool arguments, row contents, emails or
secrets: only ids, tool names, counts, durations and error labels.

## 1. Logs: what happened?

Every tool call writes one JSON line:

```json
{"event":"tool_call","tool":"list_orders","orgId":"org_123","userId":"user_456","requestId":"...","ok":true,"durationMs":42}
```

A failure adds `"ok":false` and an `errorType` (`tool_error` for a returned
`isError` result, otherwise the error's name). Queue batches log
`{"event":"queue_batch","queue":"...","messages":3}`.

- **Locally:** `npx wrangler tail` while you call the server, or the `npm run dev` terminal.
- **Deployed:** Cloudflare dashboard → your Worker → **Logs** (Workers Logs).
  Each environment is its own Worker (`learn-mcp-step-19-staging` and
  `learn-mcp-step-19-production`), so open the right one.
  Filter by `tool_call`, by a tool name, or by a `requestId` from a bug report.
- **One request:** search the `requestId`, which is also a span attribute.

## 2. Traces: where did the time go?

Spans are created with the OpenTelemetry API (`src/observability.ts`):

| Span | Wraps | Useful attributes |
| --- | --- | --- |
| `mcp.tool <name>` | one tool call | `mcp.tool.name`, `tenant.org_id`, `tenant.user_id`, `request.id` |
| `db.transaction` | one tenant transaction | `tenant.org_id`, `db.system` |
| `queue.publish` | handing events to the queue | `messaging.destination.name` |
| `queue.process` | one queue message | `messaging.destination.name`, `tenant.org_id` |
| `workflow.start` / `workflow.send_event` | Workflow calls from a tool | `workflow.name`, `tenant.org_id` |
| `workflow.publish_check` | the authority check before publishing | `workflow.name`, `tenant.org_id` |

- **Deployed:** dashboard → your Worker → **Traces**, or open one log line and
  follow its trace. A slow tool shows whether the time was in Postgres, the
  queue or the Workflow.
- **Tests and scripts:** the API is a no-op, so the same code runs without a
  collector.

## 3. Metrics: is it getting worse?

The dashboard's **Metrics** tab shows requests, errors, CPU time and duration
per Worker; Queues and Workflows have their own pages for backlog, retries and
failed instances. Use them for trends (an error rate rising after a deploy),
not for one bug.

## A short playbook

1. **A client reports a wrong answer.** Ask for the tool name and the time;
   find the `tool_call` line, then the trace. The audit log
   (`sales.audit_log` in Neon, queried per company) says who called what and
   whether it succeeded.
2. **A tool is slow.** Open the trace: a long `db.transaction` means the query
   (check indexes and the Neon dashboard), a long `queue.publish` means the
   queue, a long tool span with short children means CPU in the tool itself.
3. **Background work is stuck.** Check the Queue's backlog and dead-letter
   queue, and the Workflow instance's status (`get_report_status` also shows
   it). Queue messages carry the tenant envelope, so a log line names the
   company.
4. **Errors after a deploy.** Compare the error metric and the `errorType`
   counts with the previous version, then roll back with
   `npx wrangler rollback --env production` if needed (`RELEASE.md` has the
   full procedure).

## Cost and privacy

- Sampling is 100% while learning (`wrangler.jsonc`). Lower
  `observability.logs.head_sampling_rate` and `traces.head_sampling_rate` when
  traffic grows.
- Logs and traces are retained by Cloudflare for a limited time; the audit log
  in Neon is the long-lived record.
- Never add a field that could hold a password, a token, a connection string, an
  email or a full customer record. When in doubt, log the id, not the value.
