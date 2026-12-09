import "dotenv/config";
import path from "node:path";
import { runMigrations } from "../src/db/migrate.js";

/**
 * Runs the same numbered migrations against EVERY tenant database.
 *
 * DATABASE_URL is the shared database (owner role).
 * TENANT_DATABASE_URLS is a JSON array of owner connection strings for the
 * dedicated enterprise databases, for example:
 *   $env:TENANT_DATABASE_URLS = '["postgresql://owner:...@ep-...neon.tech/neondb?sslmode=require"]'
 *
 * Never commit those strings; keep them in .dev.vars or your shell.
 */
async function main() {
  const dotenv = await import("dotenv");
  dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

  const urls: string[] = [];
  if (process.env.DATABASE_URL) urls.push(process.env.DATABASE_URL);

  const extra = process.env.TENANT_DATABASE_URLS;
  if (extra) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(extra);
    } catch {
      throw new Error("TENANT_DATABASE_URLS must be a JSON array of connection strings.");
    }
    if (!Array.isArray(parsed) || parsed.some((url) => typeof url !== "string")) {
      throw new Error("TENANT_DATABASE_URLS must be a JSON array of connection strings.");
    }
    urls.push(...(parsed as string[]));
  }

  if (urls.length === 0) {
    throw new Error(
      "No tenant databases configured. Set DATABASE_URL (shared) and optionally TENANT_DATABASE_URLS.",
    );
  }

  const migrationsDir = path.resolve(process.cwd(), "db/migrations");
  for (const url of urls) {
    // Print only the host: a connection string contains the password.
    const host = new URL(url).host;
    console.log(`=== migrating ${host}`);
    const result = await runMigrations(url, migrationsDir);
    console.log(`    applied ${result.applied.length}, skipped ${result.skipped.length}`);
  }
  console.log("All tenant databases are up to date.");
}

main().catch((err) => {
  console.error("Tenant migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
