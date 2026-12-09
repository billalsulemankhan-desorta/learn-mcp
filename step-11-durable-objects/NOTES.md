https://learn-mcp-step-11.bilal-mcp.workers.dev/mcp

> Pending: this Worker has not been deployed yet. The URL above is the one it will have after the commands in "How to run". Replace this note once it is live.

# Step 11 Notes

## What I built
- Copied step 10 into `step-11-durable-objects/` and reconfigured it as `learn-mcp-step-11` with its own D1 (`learn-mcp-step-11-auth`) and KV (`learn-mcp-step-11-settings`).
- `UserState` Durable Object (`src/durable/user-state.ts`), bound as `USER_STATE` with the `v1` SQLite-class migration, one object per user named `org:<orgId>:user:<userId>` through the step 7 `tenantObjectName` helper.
- The object holds the draft order and the exact write-rate counter in its own storage, and sets an alarm that clears a draft untouched for 24 hours.
- Draft tools: `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`. Submit validates, marks the draft as submitting (so two parallel submits cannot make two orders), calls the existing `createOrder` logic in Neon, and clears the draft only after the order is saved.
- Rate limit: 20 write-tool calls per user per 60 seconds, checked at the start of every write tool (create_order, add_policy_document, update_company_settings, invite_member, remove_member, update_company_playbook, add_to_draft, submit_draft). `clear_draft` is always allowed. The error is recoverable and says how many seconds to wait.
- `/mcp` stays stateless (`createMcpHandler`); the Durable Object holds application state behind the verified user id, not an MCP session.

## Why the object name comes from the token
`tenantObjectName` uses only the verified company and user ids. Two users can share a user id string in different companies, and they still get different objects; a tool argument can never choose someone else's object.

## How to run (PowerShell)
Same database and Hyperdrive setup as step 07 (see that step's NOTES):

```powershell
cd "C:\Users\Hussain Computer\Documents\GitHub\learn-mcp\step-11-durable-objects"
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
- "Start a draft order: 2 x Basmati Rice 5kg for buyer@karachifoods.pk, cash, rep Ayesha, dated 2025-06-03."
- "Add 1 more Basmati Rice and 3 x Tea 950g to my draft." / "Show my draft." / "Submit it."
- "Clear my draft."
- Rate limit: make 21 write calls quickly ("Create 21 orders ..."), or run `npm run test -- test/durable/rate-limit.test.ts`. Some clients run parallel calls one after another while the window refills, so ask for enough calls to pass it at that pace; the unit test proves it with truly simultaneous calls.
- Where to see it: Cloudflare dashboard -> Workers & Pages -> learn-mcp-step-11 -> Durable Objects (the `UserState` namespace and its object ids).

## Reflection
- What I learned:
- What was hard and how I got past it:
- What I will learn next on my own:
