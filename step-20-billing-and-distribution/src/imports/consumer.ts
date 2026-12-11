import type { D1Database } from "@cloudflare/workers-types";
import type { Client } from "pg";
import { checkQueuedWork } from "../billing/queued-work";
import type { CompanyUsageNamespace } from "../billing/usage-client";
import { BusinessInputError, type DbConfig } from "../db/queries";
import { resolveConnectionString, type DataEnv } from "../db/pg";
import { forTenant } from "../db/tenant";
import { resolveTenantEnvelope } from "../tenant";
import { getImport, markImportRefused, canImportOrders, type ImportMessage } from "./imports";
import { validateRow } from "./csv";

export interface ImportConsumerEnv extends DataEnv {
  learn_mcp_step_20_auth: D1Database;
  COMPANY_USAGE: CompanyUsageNamespace;
}

/**
 * Inserts one imported order for an existing tenant transaction.
 * Reuses the same shape as create_order: the product's catalog price is
 * copied into unit_price.
 */
async function insertImportedOrder(
  client: Client,
  orgId: string,
  row: {
    rowNumber: number;
    orderDate: string;
    customerEmail: string;
    paymentMethod: "Cash" | "Bank Transfer";
    salesRep: string;
    productName: string;
    quantity: number;
  },
  importId: string,
): Promise<string> {
  const customer = await client.query<{ customer_id: number }>(
    `SELECT customer_id FROM sales.customers
     WHERE org_id = $1 AND lower(customer_email) = lower($2)`,
    [orgId, row.customerEmail],
  );
  if (!customer.rows[0]) {
    throw new BusinessInputError(`Unknown customer email "${row.customerEmail}".`);
  }

  const product = await client.query<{ product_id: number; catalog_price: string }>(
    `SELECT product_id, catalog_price FROM sales.products
     WHERE org_id = $1 AND product_name = $2`,
    [orgId, row.productName],
  );
  if (!product.rows[0]) {
    throw new BusinessInputError(`Unknown product "${row.productName}".`);
  }

  // Deterministic id: a retried message can never create a second order.
  const orderId = `IMP-${importId.slice(0, 8)}-${row.rowNumber}`;
  await client.query(
    `INSERT INTO sales.orders (org_id, order_id, order_date, customer_id, payment_method, sales_rep)
     VALUES ($1, $2, $3::date, $4, $5, $6)`,
    [orgId, orderId, row.orderDate, customer.rows[0].customer_id, row.paymentMethod, row.salesRep],
  );
  await client.query(
    `INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
     VALUES ($1, $2, $3, $4, $5)`,
    [orgId, orderId, product.rows[0].product_id, row.quantity, product.rows[0].catalog_price],
  );
  return orderId;
}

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

  const resolution = await resolveTenantEnvelope(env.learn_mcp_step_20_auth, {
    orgId: message.orgId,
    userId: message.userId,
    requestId: message.requestId,
  });
  if (!resolution.ok) {
    await markImportRefused(db, message.importId, `Refused: ${resolution.reason}`);
    return "refused";
  }
  if (!canImportOrders(resolution.ctx.role)) {
    await markImportRefused(
      db,
      message.importId,
      `Refused: role "${resolution.ctx.role}" may not import orders.`,
    );
    return "refused";
  }
  if (record.status === "refused" || record.status === "completed") return "done";

  // The plan may have been cancelled after the import was queued. Check it
  // again now, at run time, instead of finishing on a plan that is gone.
  const queued = await checkQueuedWork(env, message.orgId);
  if (!queued.ok) {
    await markImportRefused(db, message.importId, `Refused: ${queued.reason}`);
    return "refused";
  }

  await forTenant({ connectionString: db.databaseUrl, orgId: db.orgId }, async (client) => {
    await client.query(
      `UPDATE sales.imports SET status = 'running', updated_at = now()
       WHERE org_id = $1 AND import_id = $2 AND status = 'pending'`,
      [db.orgId, message.importId],
    );

    let done = 0;
    let failed = 0;

    for (const csvRow of message.rows) {
      // The idempotency ledger: a retried row conflicts and is skipped.
      const ledger = await client.query(
        `INSERT INTO sales.import_rows (org_id, import_id, row_number, status)
         VALUES ($1, $2, $3, 'done')
         ON CONFLICT (org_id, import_id, row_number) DO NOTHING
         RETURNING row_number`,
        [db.orgId, message.importId, csvRow.rowNumber],
      );
      if (ledger.rowCount === 0) continue;

      const validation = validateRow(csvRow);
      if (!validation.ok) {
        await client.query(
          `UPDATE sales.import_rows SET status = 'failed', reason = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, validation.reason],
        );
        failed++;
        continue;
      }

      // A savepoint keeps one bad row from aborting the whole batch.
      await client.query("SAVEPOINT import_row");
      try {
        const orderId = await insertImportedOrder(client, db.orgId, validation.row, message.importId);
        await client.query(
          `UPDATE sales.import_rows SET order_id = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, orderId],
        );
        done++;
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT import_row");
        const reason = err instanceof Error ? err.message : String(err);
        await client.query(
          `UPDATE sales.import_rows SET status = 'failed', reason = $4
           WHERE org_id = $1 AND import_id = $2 AND row_number = $3`,
          [db.orgId, message.importId, csvRow.rowNumber, reason],
        );
        failed++;
      }
    }

    await client.query(
      `UPDATE sales.imports SET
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
        `INSERT INTO sales.import_rows (org_id, import_id, row_number, status, reason)
         VALUES ($1, $2, $3, 'failed', 'Ran out of retries; the batch was set aside in the dead-letter queue.')
         ON CONFLICT (org_id, import_id, row_number) DO NOTHING
         RETURNING row_number`,
        [db.orgId, message.importId, csvRow.rowNumber],
      );
      if (ledger.rowCount) failed++;
    }
    await client.query(
      `UPDATE sales.imports SET
         failed_rows = failed_rows + $3,
         status = CASE WHEN done_rows + failed_rows + $3 >= total_rows THEN 'completed' ELSE status END,
         updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [db.orgId, message.importId, failed],
    );
  });
}

