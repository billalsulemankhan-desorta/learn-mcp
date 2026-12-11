#!/usr/bin/env bash
#
# Checks the boundaries written in ARCHITECTURE.md against the source.
#
# What it CANNOT catch:
#   - the shape of a Zod schema (no orgId/userId input field): a test does that
#   - a SQL query that forgot its org filter: the static query test and RLS do
#   - whether a role check runs before a write, or a tenant envelope is
#     re-checked before background work: those need review and tests
#   - a secret committed outside src/ (for example in .dev.vars or a script)
#   - runtime behaviour of any kind: this is a text search, not a proof
#
# It fails (never passes silently) when a folder it must search is missing, or
# when grep itself fails. Run it from the step folder:
#   bash scripts/check-architecture.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || { echo "FAIL [setup] cannot enter $ROOT"; exit 1; }

failures=0
checks=0

fail() { printf 'FAIL [%s] %s\n' "$1" "$2"; failures=$((failures + 1)); }
ok() { printf 'ok   [%s] %s\n' "$1" "$2"; }

# Rule 0: every folder the rules search must exist. A renamed folder must not
# turn a rule into a silent pass.
for dir in src src/db src/tools src/resources src/widgets widgets test; do
  if [ ! -d "$dir" ]; then
    echo "FAIL [setup] missing folder: $dir (the rules cannot be checked)"
    exit 1
  fi
done

# rule <name> <allowed path regex> <grep pattern> <path...>
# Allowed regex is matched against grep's "path:line:content" output.
# Use '^$' when nothing is allowed.
rule() {
  local name="$1" allowed="$2" pattern="$3"
  shift 3

  local out status
  out=$(grep -rnE --include='*.ts' --include='*.tsx' -- "$pattern" "$@" 2>&1)
  status=$?
  checks=$((checks + 1))

  if [ "$status" -eq 2 ]; then
    fail "$name" "the search itself failed (pattern: $pattern): $out"
    return
  fi
  if [ "$status" -eq 1 ]; then
    ok "$name" "no match (nothing outside the rule)"
    return
  fi

  local offenders
  offenders=$(printf '%s\n' "$out" | grep -vE "$allowed" || true)
  if [ -n "$offenders" ]; then
    fail "$name" "found outside the allowed files:"
    printf '%s\n' "$offenders" | sed 's/^/       /'
  else
    ok "$name" "only where the rule allows"
  fi
}

# 1. Only the tenant helper sets the company on a transaction.
rule "tenant-set" '^src/db/tenant\.ts:' "set_config\('app\.tenant_id'" src

# 2. Only the tenant helper opens a business transaction; migrations are the
#    one exception (schema work, never a request).
rule "business-transaction" '^src/db/(tenant|migrate)\.ts:' 'client\.query\("(BEGIN|COMMIT|ROLLBACK)"\)' src

# 3. Only one module constructs a Postgres client.
rule "pg-client" '^src/db/pg\.ts:' 'new Client\(' src

# 3b. Only the database layer opens a connection through the shared helper.
rule "pg-connections" '^src/db/(pg|tenant|migrate)\.ts:' 'withPgClient\(' src

# 4. Tools, resources and widgets never import the database driver.
rule "tools-no-pg" '^$' "from ['\"]pg['\"]" src/tools src/resources src/widgets

# 5. Tenant-prefixed KV keys and Durable Object names come from the helpers.
rule "tenant-names" '^src/tenant\.ts:' '`org:' src

# 5b. The billing lookup settings (used before a tenant is known) are set only
#     by the tenant helper, never by a tool or the webhook itself.
rule "billing-lookup-set" '^src/db/tenant\.ts:' "set_config\('app\.(checkout_session_id|stripe_subscription_id)'" src

# 6. No Worker code reads process.env (bindings do that); scripts and tests may.
rule "no-process-env" '^$' 'process\.env' src

# 7. Secret bindings are read only where they are needed.
rule "secret-reads" '^src/(index|auth)\.ts:' 'env\.(BETTER_AUTH_SECRET|REQUEST_STATE_SECRET)' src

# 8. Widgets are a separate world: no server code in the host iframe bundle.
rule "widgets-no-server" '^$' "from ['\"](\.\./)+src/" widgets

# 10. Production code never imports its tests or scripts.
rule "no-test-imports" '^$' "from ['\"](\.\./)+(test|scripts)/" src

# 11. Widgets speak the standard MCP Apps API, never one host's private global.
rule "widgets-standard-api" '^$' 'window\.openai' widgets

# 14. Stripe is spoken to in one module; everything else goes through it.
rule "stripe-boundary" '^src/billing/stripe\.ts:' 'api\.stripe\.com' src

echo ""
if [ "$failures" -gt 0 ]; then
  echo "$failures of $checks architecture rule(s) failed."
  exit 1
fi
echo "All $checks architecture rules passed."
