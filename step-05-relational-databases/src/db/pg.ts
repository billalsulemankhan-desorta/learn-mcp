import { Client } from "pg";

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
