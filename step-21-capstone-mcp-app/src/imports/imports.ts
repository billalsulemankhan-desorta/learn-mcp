import { forTenant } from "../db/tenant";
import type { DbConfig } from "../db/inventory";
import { inventoryRole } from "../tenant";
import type { CsvRow, ImportKind } from "./csv";

/** One batch of one import, carried with the tenant envelope. */
export interface ImportMessage {
  orgId: string;
  userId: string;
  requestId: string;
  importId: string;
  kind: ImportKind;
  rows: CsvRow[];
}

export const IMPORT_QUEUE_BATCH = 50;

/** Who may import what: a price list changes costs, so only a manager. */
export function canImport(role: string, kind: ImportKind): boolean {
  if (inventoryRole(role) === "manager") return true;
  return kind === "stock_count";
}

function tenantCtx(db: DbConfig) {
  return { connectionString: db.databaseUrl, orgId: db.orgId };
}

export interface ImportRecord {
  import_id: string;
  kind: ImportKind;
  status: string;
  total_rows: number;
  done_rows: number;
  failed_rows: number;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ImportFailure {
  row_number: number;
  reason: string | null;
}

const IMPORT_COLUMNS = `import_id, kind, status, total_rows, done_rows, failed_rows, reason,
       created_at::text AS created_at, updated_at::text AS updated_at`;

export async function createImport(
  db: DbConfig,
  input: { importId: string; userId: string; kind: ImportKind; totalRows: number },
): Promise<void> {
  await forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `INSERT INTO inventory.imports (org_id, import_id, kind, created_by, total_rows)
       VALUES ($1, $2, $3, $4, $5)`,
      [db.orgId, input.importId, input.kind, input.userId, input.totalRows],
    );
  });
}

export async function getImport(db: DbConfig, importId: string): Promise<ImportRecord | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ImportRecord>(
      `SELECT ${IMPORT_COLUMNS} FROM inventory.imports WHERE org_id = $1 AND import_id = $2`,
      [db.orgId, importId],
    );
    return res.rows[0] ?? null;
  });
}

export async function listImports(db: DbConfig, limit: number): Promise<ImportRecord[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ImportRecord>(
      `SELECT ${IMPORT_COLUMNS} FROM inventory.imports WHERE org_id = $1
       ORDER BY created_at DESC LIMIT $2`,
      [db.orgId, limit],
    );
    return res.rows;
  });
}

export async function listFailures(
  db: DbConfig,
  importId: string,
  limit: number,
): Promise<ImportFailure[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ImportFailure>(
      `SELECT row_number, reason FROM inventory.import_rows
       WHERE org_id = $1 AND import_id = $2 AND status = 'failed'
       ORDER BY row_number LIMIT $3`,
      [db.orgId, importId, limit],
    );
    return res.rows;
  });
}

export async function markImportRefused(
  db: DbConfig,
  importId: string,
  reason: string,
): Promise<void> {
  await forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `UPDATE inventory.imports SET status = 'refused', reason = $3, updated_at = now()
       WHERE org_id = $1 AND import_id = $2`,
      [db.orgId, importId, reason],
    );
  });
}
