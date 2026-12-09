https://learn-mcp-step-08.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 08 Notes

## What I built
- Copied step 07 into `step-08-semantic-search-pgvector/` and reconfigured it as `learn-mcp-step-08` with its own D1 (`learn-mcp-step-08-auth`) and KV (`learn-mcp-step-08-settings`).
- `db/migrations/0008_pgvector_policies.sql`: `CREATE EXTENSION vector`, `sales.policy_documents` and `sales.policy_passages` (`org_id`, document, line, content, `embedding vector(1024)`), product `description` + `description_embedding vector(1024)`, forced RLS with `USING`/`WITH CHECK` on the new tables, connector grants and HNSW indexes.
- `src/embeddings.ts`: `embedTexts()` through the `AI` binding with `@cf/baai/bge-m3`, a hard 1,024-dimension check, and a deterministic hashing test embedder (`EMBEDDER=test`).
- `src/policies.ts`: one passage per numbered rule, size validation and thresholds.
- Tools: `search_sales_policy` (top three cited passages, or abstain), `find_products` (products by description), admin-only `add_policy_document` (replaces a document in one transaction).
- `scripts/embed.ts`: loads two companies' policies and product-description embeddings. `scripts/eval-retrieval.ts`: runs `evals/retrieval.json` and fails below its thresholds.
- `evals/retrieval.json`: twelve questions, six per company (five answerable, one off-topic).

## Why the question and the passages use the same model
Each embedding model has its own coordinate system: dimension 7 in one model means nothing in another. A question embedded with bge-m3 can only be compared with passages embedded by bge-m3. Mixing models gives numbers that look valid but are meaningless, so every vector in a column comes from the same model, and the dimension check fails loudly if that ever changes.

## How to run (PowerShell)

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-08-semantic-search-pgvector"
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars
# DATABASE_URL, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE,
# BETTER_AUTH_SECRET, BETTER_AUTH_URL, and optionally
# WORKERS_AI_API_TOKEN + CLOUDFLARE_ACCOUNT_ID for the real embedding model.

npm run migrate
# (dedicated tenant DBs too:)
$env:TENANT_DATABASE_URLS = '["<enterprise OWNER connection string>"]'
npm run migrate:all

# Load policies for two companies (use your real org ids):
npm run embed -- --org <company A org id> --org2 <company B org id>

# Retrieval check (real model if WORKERS_AI_API_TOKEN is set, else the test embedder):
npm run eval:retrieval -- --org-a <company A org id> --org-b <company B org id>
```

## Measured results
- Test embedder, after loading both companies: **found in top three 100% (10/10)**, **correct abstentions 100% (2/2)**, with the test threshold of 0.3. The eval file's minimum is 80% / 100%.
- The real bge-m3 threshold is set to 0.6 (`POLICY_THRESHOLD`) and still needs tuning on your Neon data with `WORKERS_AI_API_TOKEN` set: record the number here after the run.
- `EXPLAIN` at 300 passages: Postgres chose a bitmap index scan on the `(org_id, ...)` primary key plus a sort, **not** the HNSW index. That is expected at this size; HNSW starts paying off as the passage table grows, at the cost of exactness.

## Cost
- One `vector(1024)` is 1,024 floats x 4 bytes = 4 KiB per passage, plus HNSW graph overhead (roughly 1.5-2x). A thousand passages is about 8-12 MB - tiny on Neon.
- Workers AI charges per token embedded; the free daily allowance covers this bootcamp's traffic. Check the pricing page before embedding large document sets.

## Hybrid search
Not added yet. The question set currently has no product-code or SKU questions, where word search beats meaning search. Add it when the catalog has codes and the question set shows a case that meaning search misses: merge the two rankings and keep it only if found-in-top-three improves.

## Remaining checklist items (yours)
- [ ] Fork synced with the bootcamp repo
- [ ] All code pushed to your fork
- [ ] Hyperdrive configs created, ids pasted into `wrangler.jsonc`, deployed, and `/mcp` works
- [ ] `npm run embed` run with the real bge-m3 model, then `npm run eval:retrieval`; record the threshold and the found/abstain numbers here
- [ ] Project defence video recorded and its link added here (milestone step)
- [ ] Works in claude.ai/Claude Desktop and ChatGPT
- [ ] Screenshots `claude.png` and `chatgpt.png` - none in this folder yet
- [ ] Tag `step-08-done` pushed
- [ ] Submission form filled for this step

## Reflection
- [Reflection line 1 - fill in your own takeaway]
- [Reflection line 2 - what was hard and how you got past it]
- [Reflection line 3 - what you will learn next on your own]
