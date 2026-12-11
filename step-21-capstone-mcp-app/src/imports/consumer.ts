import type { D1Database } from "@cloudflare/workers-types";
import type { Client } from "pg";
import type { DbConfig } from "../db/inventory";
import { resolveConnectionString, type DataEnv } from "../db/pg";
import { forTenant } from "../db/tenant";
import { resolveTenantEnvelope } from "../tenant";
import { canImport, getImport, markImportRefused, type ImportMessage } from "./imports";
import { validateRow, type ImportKind } from "./csv";

export interface ImportConsumerEnv extends DataEnv {
  learn_mcp_step_21_auth: D1Database;
}

/**
 * Applies one validated row inside the import's tenant transaction.
 * Returns what it changed for the ledger. A missing SKU is a row failure.
 */
async function applyRow(
  client: Client,
  orgId: string,
  message: ImportMessage,
  row: { rowNumber: number; sku: string; value: number },
): Promise<string> {
  const product = await client.query<{ product_id: number; on_hand: number }>(
    `SELECT product_id, on_hand FROM inventory.stock_on_hand
     WHERE org_id = $1 AND lower(sku) = lower($2)`,
    [orgId, row.sku],
  );
  if (!product.rows[0]) {
    throw new RowProblem(`Unknown SKU "${row.sku}". Nothing was changed for this row.`);
  }

  if (message.kind === "price_list") {
    await client.query(
      `UPDATE inventory.products SET cost_price = $3 WHERE org_id = $1 AND product_id = $2`,
      [orgId, product.rows[0].product_id, row.value],
    );
    return `${row.sku}: cost ${row.value.toFixed(2)}`;
  }

  const delta = row.value - product.rows[0].on_hand;
  if (delta !== 0) {
    await client.query(
      `INSERT INTO inventory.stock_movements
         (org_id, product_id, movement_type, quantity, reason, reference, created_by)
       VALUES ($1, $2, 'count', $3, $4, $5, $6)`,
      [
        orgId,
        product.rows[0].product_id,
        delta,
        `Stock count import: counted ${row.value}, system had ${product.rows[0].on_hand}`,
        message.importId,
        message.userId,
      ],
    );
  }
  return `${row.sku}: counted ${row.value} (${delta >= 0 ? "+" : ""}${delta})`;
}

/** A row's own problem: recorded as failed, never retried. */
class RowProblem extends Error {}

/**
 * Processes one queue message.
 *
 * Retries (the caller calls message.retry()) only for transient problems: a
 * database connection error or any unexpected exception. Row problems are
 * recorded as failed rows, and a removed or forbidden user marks the import
 * refused, so those are acknowledged instead of retried forever.
 */
export async function processImportMessage(
  env: ImportConsumerEnv,
  message: ImportMessage,
): Promise<"done" | "refused"> {
  const db: DbConfig = { databaseUrl: resolveConnectionString(env), orgId: message.orgId };

  // The import must belong to this company before anything else.
  const record = await getImport(db, message.importId);
  if (!record) return "done";

  // Authority at run time: the user may have been removed or demoted since
  // the import was queued, so membership and role are re-read now.
  const resolution = await resolveTenantEnvelope(env.learn_mcp_step_21_auth, {
    orgId: message.orgId,
    userId: message.userId,
    requestId: message.requestId,
  });
  if (!resolution.ok) {
    await markImportRefused(db, message.importId, `Refused: ${resolution.reason}`);
    return "refused";
  }
  if (!canImport(resolution.ctx.role, message.kind)) {
    await markImportRefused(
      db,
      message.importId,
      `Refused: role "${resolution.ctx.role}" may not import a ${message.kind}.`,
    );
    return "refused";
  }
  if (record.status === "refused" || record.status === "completed") return "done";

  await forTenant({ connectionString: db.databaseUrl, orgId: db.orgId }, async (client) => {
    await client.query(
      `UPDATE inventory.imports SET status = 'running', updated_at = now()
       WHERE org_id = $1 AND import_id = $2 AND status = 'pending'`,
      [db.orgId, message.importId],
    );

    let done = 0;
    let failed = 0;

    for (const csvRow of message.rows) {
      // The idempotency ledger: a retried row conflicts and is skipped.
      const ledger = await client.query(
        `INSERT INTO inventory.import_rows (org_id, import_id, row_number, status)
         VALUES ($1, $2, $3, 'done')
         ON CONFLICT (org_id, import_id, row_number) DO NOTHING
         RETURNING row_number`,
        [db.orgId, message.importId, csvRow.rowNumber],
      );
      if (ledger.rowCount === 0) continue;

      const validation = validateRow(message.kind, csvRow);
      if (!validation.ok) {
        await client.query(
          `UPDATE inventory.import_rows SET status = 'failed', reason = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, validation.reason],
        );
        failed++;
        continue;
      }

      // A savepoint keeps one bad row from aborting the whole batch.
      await client.query("SAVEPOINT import_row");
      try {
        const reference = await applyRow(client, db.orgId, message, validation.row);
        await client.query(
          `UPDATE inventory.import_rows SET reference = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, reference],
        );
        done++;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT import_row");
        const reason = err instanceof Error ? err.message : String(err);
        await client.query(
          `UPDATE inventory.import_rows SET status = 'failed', reason = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, reason],
        );
        failed++;
      }
    }

    await client.query(
      `UPDATE inventory.imports SET
         done_rows = done_rows + $3,
         failed_rows = failed_rows + $4,
         status = CASE WHEN done_rows + failed_rows + $3 + $4 >= total_rows THEN 'completed' ELSE 'running' END,
         updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [db.orgId, message.importId, done, failed],
    );
  });

  return "done";
}

/** Marks a message's rows failed after the DLQ gave up on it, so the import ends. */
export async function processDeadLetterMessage(
  env: ImportConsumerEnv,
  message: ImportMessage,
): Promise<void> {
  const db: DbConfig = { databaseUrl: resolveConnectionString(env), orgId: message.orgId };
  const record = await getImport(db, message.importId);
  if (!record || record.status === "refused") return;

  await forTenant({ connectionString: db.databaseUrl, orgId: db.orgId }, async (client) => {
    let failed = 0;
    for (const csvRow of message.rows) {
      const ledger = await client.query(
        `INSERT INTO inventory.import_rows (org_id, import_id, row_number, status, reason)
         VALUES ($1, $2, $3, 'failed', 'Ran out of retries; the batch was set aside in the dead-letter queue.')
         ON CONFLICT (org_id, import_id, row_number) DO NOTHING
         RETURNING row_number`,
        [db.orgId, message.importId, csvRow.rowNumber],
      );
      if (ledger.rowCount) failed++;
    }
    await client.query(
      `UPDATE inventory.imports SET
         failed_rows = failed_rows + $3,
         status = CASE WHEN done_rows + failed_rows + $3 >= total_rows THEN 'completed' ELSE status END,
         updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [db.orgId, message.importId, failed],
    );
  });
}
