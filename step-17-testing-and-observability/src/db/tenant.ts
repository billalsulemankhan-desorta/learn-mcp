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
