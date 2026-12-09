import type { TenantContext } from "../tenant";

/** Connection strings for each Hyperdrive binding this deployment has. */
export type TenantDatabases = Record<string, { connectionString: string }>;

export interface TenantDatabase {
  connectionString: string;
  binding: string;
}

/**
 * The one place that turns a tenant context into a database connection.
 * Tools receive the resulting connection string and never learn which tier
 * (shared or enterprise) they are running for.
 */
export function databaseForTenant(
  ctx: Pick<TenantContext, "orgId" | "databaseBinding">,
  databases: TenantDatabases,
): TenantDatabase {
  const database = databases[ctx.databaseBinding];
  if (!database?.connectionString) {
    throw new Error(
      `No database is configured for binding "${ctx.databaseBinding}". Check the tenants table and wrangler.jsonc.`,
    );
  }
  return { connectionString: database.connectionString, binding: ctx.databaseBinding };
}
