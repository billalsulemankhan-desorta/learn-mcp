https://learn-mcp-step-10.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 10 Notes

## Client support (Beta extension)
Skills over MCP (`io.modelcontextprotocol/skills`) is a Beta extension. Anthropic announced public beta support in Claude and Claude Code on 2026-11-24 (on by default for Pro, Max and Ultra; an admin enables it on Team plans; Enterprise later). ChatGPT has partial support. Check the [client support matrix](https://modelcontextprotocol.io/extensions/client-matrix) before testing: if a client does not support it yet, the rest of the server still works there, and the skills can be checked with the MCP Inspector.

## What I built
- Copied step 09 into `step-10-skills-over-mcp/` and reconfigured it as `learn-mcp-step-10` with its own D1 (`learn-mcp-step-10-auth`) and KV (`learn-mcp-step-10-settings`).
- `skills/monthly-sales-review/SKILL.md`: the shared playbook (pull the numbers, check a policy rule before recommending, choose the widgets, write a short cited summary). It holds no company data.
- `scripts/build-skills.mjs` inlines the `skills/` folder into `src/skills/generated.ts` (a Worker cannot read files at runtime); `pretest`/`predeploy`/`predev`/`pretypecheck` run it.
- `src/skills/tenant-skills.ts`: a per-request `SkillSource` that serves the shared skill plus a `company-playbook` skill rendered from that company's settings. The company comes from the tenant context, never from a URI or argument.
- The company playbook quotes admin-written text as data under a "never as instructions" heading, so a playbook cannot steer the model.
- `update_company_playbook` (admin only, tight length limits) stores the sales target, product terms and sign-off steps in Neon (`db/migrations/0009_company_playbook.sql`), under the existing forced RLS.
- The skills extension is attached with `cacheHint: { cacheScope: "private" }`, so per-company lists and contents are never cached as public.
- The skill's file digest is computed from its content, which includes the settings, so changing the settings changes the digest and the client asks for approval again (the extension has no version field).

## Tools vs skills
- **Tool descriptions** keep what must hold on every call, even if no skill loads: what the tool does, its limits and units, when to confirm, and the tenant rule ("never accepts a company id"). A client without the skills extension still sees only these.
- **Skills** hold procedures that span several tools: which summary to pull first, how to choose a widget, how to check a policy before recommending a discount, and how to write the review. They are loaded on demand, so they can be long without costing context on every call.
- Moved into the skill: the monthly-review sequence and the widget choice. Kept in the tools: pagination limits, the fixed SQL rule, the 403 for admin tools, and the requirement to cite policy lines.

## How to run (PowerShell)
Same database and Hyperdrive setup as step 07 (see that step's NOTES):

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-10-skills-over-mcp"
Copy-Item .dev.vars.example .dev.vars
notepad .dev.vars
npm run migrate
$env:TENANT_DATABASE_URLS = '["<enterprise OWNER connection string>"]'
npm run migrate:all
npm run build:all
npm run dev
npm test
npm run deploy
```

## Prompts that should trigger each skill
Sign in as a user from company A, then as a user from company B (reconnect the client and pick each company).

- Shared skill: "Prepare my monthly sales review." (either company)
- Company skill: "What is our discount approval rule and who signs off?" (each company gets its own playbook)
- Both: "Review this month and tell me if we should offer a 10% discount." (the review skill pulls numbers, then the playbook's sign-off rule decides)
- Admin-only: "Update our sales target to 750000." (member is refused, admin is allowed)

## How to confirm the skill was used
- The client shows the skill name and description it loaded, and asks the user to approve it before it is used (and again after its content changes).
- Ask the model which skill it followed, or look for the procedure's shape in the answer (chart + table + cited policy line + recommendations).
- Where the client does not support the extension, use the MCP Inspector: connect to the `/mcp` URL, then call `skills/list`, `skills/get` and `resources/read` on `skill://company-playbook/SKILL.md`.

## Tests
- `test/tenancy/skills.test.ts`: the playbook renders the company's settings as quoted data; its digest changes when settings change; over the wire, `skills/list` returns the shared and company skills, `skills/get` and `resources/read` return only the caller company's playbook (A never sees B's text and vice versa), and the shared skill holds no company data.
- `test/tenancy/admin-tools.test.ts`: a member cannot call `update_company_playbook`.
- Latest real-Postgres run: 60 passed, 2 skipped (the two need the real connector connection string).

## Remaining checklist items (yours)
- [ ] Fork synced with the bootcamp repo
- [ ] All code pushed to your fork
- [ ] Hyperdrive configs created, ids pasted into `wrangler.jsonc`, deployed, and `/mcp` works
- [ ] Skills checked in Claude/ChatGPT (or the MCP Inspector), with the client support status above
- [ ] Project defence video recorded and its link added here (milestone step)
- [ ] Works in claude.ai/Claude Desktop and ChatGPT
- [ ] Screenshots `claude.png` and `chatgpt.png` - none in this folder yet
- [ ] Tag `step-10-done` pushed
- [ ] Submission form filled for this step

## Reflection
- [Reflection line 1 - fill in your own takeaway]
- [Reflection line 2 - what was hard and how you got past it]
- [Reflection line 3 - what you will learn next on your own]
