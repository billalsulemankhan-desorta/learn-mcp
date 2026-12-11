# Step 16 notes: Security hardening

Live `/mcp` URL: _TODO after deploy_

## What this step adds

- A written threat model in `SECURITY.md`, with each risk, its fix and the test that proves it.
- A second, explicit token check (`src/security/tokens.ts`): audience, expiry and issuer, with 401 responses.
- Per-tool scopes by role (`src/security/scopes.ts`): a member reads and manages their events; an admin also writes.
- Sealed confirmations (`src/security/confirmations.ts`): the SDK's `createRequestStateCodec` with HMAC-SHA256, a
  short expiry, and a bind to company + user, plus the tool and argument hash inside the signed payload. The
  destructive `unsubscribe_events` tool asks through an elicitation form, with a `previewOnly` / `confirmationToken`
  two-call fallback for clients without elicitation.
- Untrusted text marking (`src/security/untrusted.ts`): database and event text is labelled as data and stripped of
  control characters before it reaches the model.
- An audit log (`sales.audit_log`, migration `0013_audit_log.sql`): user, tool, result, duration. Never arguments or data.

## Manual setup

1. Neon: create the `step-16` branch from step 15's, then `npm run migrate` (applies `0013_audit_log.sql`).
2. Copy `.dev.vars.example` to `.dev.vars`, fill in your values, generate a new `BETTER_AUTH_SECRET` and a
   `REQUEST_STATE_SECRET` of 32+ random characters.
3. Create the step's own KV, D1, Hyperdrive and queue resources (same commands as step 15, with `step-16`) and paste
   the ids into `wrangler.jsonc`.
4. Apply the D1 migrations, set the secrets with `wrangler secret put`, deploy, and record the `/mcp` URL above.

## Testing it

- `npm test` runs the security tests: token audience/expiry/issuer, scopes, sealed confirmations (tampered,
  expired, replayed by another company), untrusted text and webhook URL checks.
- In Claude: ask for `unsubscribe_events`; the client shows a confirmation form. Try the two-call fallback with
  `previewOnly: true`, then send the returned token back.
- Try a member account: `create_order` is refused with a 403-style message; `unsubscribe_events` still works.

## Reflection

- What I learned:
- What was hard, and how I got past it:
- What I will learn next on my own:
