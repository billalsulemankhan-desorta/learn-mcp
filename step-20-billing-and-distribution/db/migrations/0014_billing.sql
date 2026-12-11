-- 0014_billing.sql
-- Plans, Checkout sessions and processed Stripe events.
--
-- Billing lives in the shared database even for an enterprise company: a
-- subscription belongs to the company as a customer, and the webhook (which
-- has no signed-in user) must be able to find it in exactly one place.
-- Every row still carries org_id and is still guarded by forced row-level
-- security, so one company can never read or change another's plan.

CREATE TABLE IF NOT EXISTS sales.company_plans (
  org_id                 text PRIMARY KEY,
  plan_id                text NOT NULL DEFAULT 'free',
  -- none | active | trialing | past_due | canceled | unpaid | incomplete
  subscription_status    text NOT NULL DEFAULT 'none',
  stripe_customer_id     text,
  stripe_subscription_id text,
  current_period_end     timestamptz,
  -- The out-of-order guard: a Stripe event older than this changes nothing.
  plan_changed_at        timestamptz NOT NULL DEFAULT 'epoch',
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- One Stripe subscription can only back one company.
CREATE UNIQUE INDEX IF NOT EXISTS company_plans_subscription_idx
  ON sales.company_plans (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sales.checkout_sessions (
  org_id       text NOT NULL,
  session_id   text NOT NULL,
  plan_id      text NOT NULL,
  checkout_url text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, session_id),
  -- The webhook looks a session up across companies, so it must be unique.
  UNIQUE (session_id)
);

CREATE INDEX IF NOT EXISTS checkout_sessions_recent_idx
  ON sales.checkout_sessions (org_id, plan_id, created_at DESC);

-- One row per Stripe event id that reached this server: the dedupe ledger.
CREATE TABLE IF NOT EXISTS sales.stripe_events (
  org_id        text NOT NULL,
  event_id      text NOT NULL,
  event_type    text NOT NULL,
  event_created timestamptz NOT NULL,
  applied       boolean NOT NULL DEFAULT false,
  reason        text,
  received_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, event_id)
);

ALTER TABLE sales.company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.company_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.checkout_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE sales.stripe_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.stripe_events FORCE ROW LEVEL SECURITY;

-- The normal path: a request has a company, set in its transaction.
DROP POLICY IF EXISTS tenant_isolation ON sales.company_plans;
CREATE POLICY tenant_isolation ON sales.company_plans FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON sales.checkout_sessions;
CREATE POLICY tenant_isolation ON sales.checkout_sessions FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON sales.stripe_events;
CREATE POLICY tenant_isolation ON sales.stripe_events FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

-- The webhook's narrow lookups. It arrives with no user, only a session id or
-- a subscription id this server stored earlier. The matching setting is set
-- only in src/db/tenant.ts (forBillingLookup), and the query it runs returns
-- only org_id. Permissive policies OR together with tenant_isolation above,
-- so a normal tenant request is unaffected.
DROP POLICY IF EXISTS checkout_session_lookup ON sales.checkout_sessions;
CREATE POLICY checkout_session_lookup ON sales.checkout_sessions FOR SELECT
  USING (session_id = current_setting('app.checkout_session_id', true));

DROP POLICY IF EXISTS subscription_lookup ON sales.company_plans;
CREATE POLICY subscription_lookup ON sales.company_plans FOR SELECT
  USING (stripe_subscription_id = current_setting('app.stripe_subscription_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.company_plans TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.checkout_sessions TO app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.stripe_events TO app_connector;
