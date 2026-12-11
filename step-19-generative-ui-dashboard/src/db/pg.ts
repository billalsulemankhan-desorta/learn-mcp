import { Client } from "pg";

/**
 * Where a database connection can come from.
 *
 * In the deployed Worker the only source is the HYPERDRIVE binding, which pools
 * connections to Neon. DATABASE_URL is the fallback for local scripts and
 * tests (the owner role, which can also change the schema).
 */
export interface DataEnv {
  HYPERDRIVE?: { connectionString: string };
  DATABASE_URL?: string;
}

export function resolveConnectionString(env: DataEnv): string {
  if (env.HYPERDRIVE?.connectionString) {
    // Observable in `npx wrangler tail`: confirms the request used the pooled
    // Hyperdrive connection rather than a direct one.
    console.log("[db] using the HYPERDRIVE binding (pooled connection)");
    return env.HYPERDRIVE.connectionString;
  }
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "No database connection configured. Bind HYPERDRIVE or set DATABASE_URL (local only).",
    );
  }
  return connectionString;
}

/**
 * Create a node-postgres Client for Neon/Postgres.
 * IMPORTANT: attach an `error` listener to every Client so a dropped
 * connection is logged instead of crashing the Worker as an unhandled error.
 */
export function createPgClient(connectionString: string): Client {
  const client = new Client({
    connectionString,
    // Neon requires SSL; node-postgres uses sslmode from the connection string,
    // but we also allow the common "sslmode=require" case.
    ssl: connectionString.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined,
  });

  client.on("error", (err: Error) => {
    // Log and keep the Worker alive; the next request will create a new client.
    console.error("[pg] client error (connection dropped?):", err.message);
  });

  return client;
}

/** Run a callback with a connected Client, always closing it afterwards. */
export async function withPgClient<T>(
  connectionString: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = createPgClient(connectionString);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[pg] error closing client:", message);
    });
  }
}
