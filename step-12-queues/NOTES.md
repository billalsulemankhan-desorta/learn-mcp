https://learn-mcp-step-12.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 12 Notes

## What I built
- Copied step 11 into `step-12-queues/` and reconfigured it as `learn-mcp-step-12` with its own D1 (`learn-mcp-step-12-auth`) and KV (`learn-mcp-step-12-settings`).
- Queues `learn-mcp-step-12-order-imports` and `learn-mcp-step-12-order-imports-dlq` (created), bound to this Worker as producer and consumer.
- `db/migrations/0010_imports.sql`: `sales.imports` and `sales.import_rows` under forced RLS. `(org_id, import_id, row_number)` is the idempotency ledger.
- `bulk_import_orders`: validates the CSV header and size, records the import, splits rows into batches of 50, sends each batch with the tenant envelope, returns the import id at once.
- Queue consumer: re-reads the company and user from the envelope, re-checks membership and role in D1, refuses the import if the user was removed, inserts rows in a tenant transaction through the router (RLS applies), records failed rows with reasons, and uses savepoints so one bad row does not abort a batch.
- Deterministic `IMP-<importId>-<rowNumber>` order ids plus the ledger make a retried message harmless.
- A dead-letter consumer marks its rows failed, so an import finishes instead of waiting forever.
- `get_import_status`: rows done, rows failed with reasons, finished or not, for the signed-in company only.

## Retry or not
- **Retry** (throw): connection errors, unexpected database failures. The message goes back to the queue; after `max_retries` it lands in the DLQ.
- **No retry** (record and continue): a bad row (bad date, unknown customer or product). The reason is stored for that row.
- **No retry** (refuse the import): the user is no longer a member or lacks the role.

## How to run (PowerShell)
Same database and Hyperdrive setup as step 07 (see that step's NOTES):

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-12-queues"
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars
npm install
npm run migrate
$env:TENANT_DATABASE_URLS = '["<enterprise OWNER connection string>"]'
npm run migrate:all
npx wrangler secret put BETTER_AUTH_SECRET
npm run deploy
```

## Sample CSV (with bad rows)
```csv
order_date,customer_email,payment_method,sales_rep,product_name,quantity
2025-06-01,buyer@karachifoods.pk,Cash,Ayesha,Basmati Rice 5kg,2
2025-06-01,buyer@karachifoods.pk,Cash,Ayesha,Tea 950g,3
2025-06-02,ghost@example.com,Cash,Ayesha,Basmati Rice 5kg,1
2025-06-02,buyer@karachifoods.pk,Cash,Ayesha,No Such Product,1
2025-13-99,buyer@karachifoods.pk,Cash,Ayesha,Basmati Rice 5kg,1
```

## Prompts to try (Claude / ChatGPT)
- "Bulk import these CSV order lines: <paste>. Then check the import status until it finishes."
- "Use get_import_status for my latest import and summarize the failed rows."
- "Import this CSV, then ask me for the next file."

## Where to look in the dashboard
Cloudflare dashboard -> Workers & Pages -> Queues -> `learn-mcp-step-12-order-imports` (and the `-dlq`) shows backlog, messages processed, retries and the dead-letter queue.

## File uploads later
Once clients support MCP's File Uploads extension, `bulk_import_orders` would stop taking CSV text in the tool call: the server would return an upload target (for example a pre-signed R2 URL under an `org:<orgId>:` key), the client would upload the file directly, and the tool would only take the object key. The model would no longer see the rows, and the size limit could grow.

## Reflection
- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
