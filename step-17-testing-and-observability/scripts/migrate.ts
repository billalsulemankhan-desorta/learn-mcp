import "dotenv/config";
import { runMigrations } from "../src/db/migrate.js";
import path from "node:path";

async function main() {
  // Load .dev.vars for local runs if DATABASE_URL not already set.
  if (!process.env.DATABASE_URL) {
    // dotenv/config already loaded .env; also try .dev.vars (wrangler style)
    const dotenv = await import("dotenv");
    dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set. Put it in .dev.vars or your environment (never commit it).");
    process.exit(1);
  }

  const migrationsDir = path.resolve(process.cwd(), "db/migrations");
  const result = await runMigrations(connectionString, migrationsDir);
  console.log(`Migrations complete. Applied: ${result.applied.length}, skipped: ${result.skipped.length}.`);
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
