import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { withPgClient } from "./pg.js";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Apply numbered .sql migrations in order, tracking applied ones in
 * schema_migrations. Safe to run repeatedly (idempotent).
 */
export async function runMigrations(
  connectionString: string,
  migrationsDir: string,
): Promise<MigrationResult> {
  return withPgClient(connectionString, async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id serial PRIMARY KEY,
        filename text NOT NULL UNIQUE,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const entries = await readdir(migrationsDir);
    const files = entries.filter((f) => /^\d+.*\.sql$/.test(f)).sort();

    const appliedRows = await client.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations ORDER BY filename",
    );
    const appliedSet = new Set(appliedRows.rows.map((r) => r.filename));

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const file of files) {
      if (appliedSet.has(file)) {
        skipped.push(file);
        continue;
      }
      const raw = await readFile(path.join(migrationsDir, file), "utf8");
      // Strip a UTF-8 BOM if an editor added one: Postgres rejects it as a
      // syntax error ("syntax error at or near ...") at the start of a file.
      const sql = raw.replace(/^\uFEFF/, "");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
        console.log(`applied: ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    return { applied, skipped };
  });
}
