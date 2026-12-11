import type { Client } from "pg";
import { withSpan } from "../observability";
import { withPgClient } from "./pg.js";

/**
 * The company a request acts for. It comes from the verified access token
 * (never from a tool argument) and its membership is re-checked in D1.
 */
export interface TenantContext {
  connectionString: string;
  orgId: string;
}

/**
 * Run a tool's queries inside one transaction that is scoped to one company.
 *
 * `set_config('app.tenant_id', $1, true)` is transaction-local: Postgres resets
 * it on COMMIT/ROLLBACK, so a pooled connection can never carry the last
 * request's company into the next request (book lesson 19.9).
 *
 * The value is passed as a parameter, never interpolated into the SQL.
 */
export async function forTenant<T>(
  ctx: TenantContext,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  // One span per tenant transaction, so a slow tool points at the database.
  // The attribute is the company id, never a connection string.
  return withSpan(
    "db.transaction",
    { "db.system": "postgresql", "db.operation.name": "transaction", "tenant.org_id": ctx.orgId },
    () =>
      withPgClient(ctx.connectionString, async (client) => {
        await client.query("BEGIN");
        try {
          await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
          const result = await fn(client);
          await client.query("COMMIT");
          return result;
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {
            // The connection may already be broken; the original error is the useful one.
          });
          throw err;
        }
      }),
  );
}

/** What a Stripe webhook may look up before it knows the company. */
export type BillingLookup =
  | { kind: "checkout"; sessionId: string }
  | { kind: "subscription"; subscriptionId: string };

/**
 * The webhook's one narrow read, before a tenant is known.
 *
 * Stripe's event is not a signed-in user, so there is no company in a token.
 * The event does carry a Checkout session id (or a subscription id) that this
 * server itself recorded against exactly one company. This transaction sets a
 * single, narrow database setting that the row-level security policy on the
 * billing tables allows a SELECT for - and the caller's query returns only the
 * company id. Everything after that runs through forTenant with the company.
 */
export async function forBillingLookup<T>(
  connectionString: string,
  lookup: BillingLookup,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return withPgClient(connectionString, async (client) => {
    await client.query("BEGIN");
    try {
      if (lookup.kind === "checkout") {
        await client.query("SELECT set_config('app.checkout_session_id', $1, true)", [
          lookup.sessionId,
        ]);
      } else {
        await client.query("SELECT set_config('app.stripe_subscription_id', $1, true)", [
          lookup.subscriptionId,
        ]);
      }
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {
        // The original error is the useful one.
      });
      throw err;
    }
  });
}
