import type { D1Database } from "@cloudflare/workers-types";
import type { Client } from "pg";
import { forTenant } from "../db/tenant";
import type { DbConfig } from "../db/queries";

function tenantCtx(db: DbConfig) {
  return { connectionString: db.databaseUrl, orgId: db.orgId };
}

export interface ReportRow {
  report_id: string;
  year: number;
  status: string;
  summary: ReportSummary | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportSummary {
  year: number;
  totalRevenue: string;
  totalOrders: number;
  byMonth: { month: string; revenue: string; orders: number }[];
  topProducts: { product_name: string; revenue: string }[];
  topCustomers: { customer_name: string; revenue: string }[];
}

export interface ReportLine {
  order_id: string;
  order_date: string;
  product_name: string;
  customer_name: string;
  quantity: number;
  revenue: number;
}

const REPORT_COLUMNS = `report_id, year, status, summary, reason,
       created_at::text AS created_at, updated_at::text AS updated_at`;

export async function createReport(
  db: DbConfig,
  input: { reportId: string; userId: string; year: number },
): Promise<void> {
  await forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `INSERT INTO sales.reports (org_id, report_id, created_by, year)
       VALUES ($1, $2, $3, $4)`,
      [db.orgId, input.reportId, input.userId, input.year],
    );
  });
}

export async function getReport(db: DbConfig, reportId: string): Promise<ReportRow | null> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<ReportRow>(
      `SELECT ${REPORT_COLUMNS} FROM sales.reports WHERE org_id = $1 AND report_id = $2`,
      [db.orgId, reportId],
    );
    return res.rows[0] ?? null;
  });
}

export async function updateReport(
  db: DbConfig,
  reportId: string,
  patch: { status?: string; summary?: ReportSummary; reason?: string },
): Promise<void> {
  await forTenant(tenantCtx(db), async (client) => {
    await client.query(
      `UPDATE sales.reports SET
         status = COALESCE($3, status),
         summary = COALESCE($4, summary),
         reason = COALESCE($5, reason),
         updated_at = now()
       WHERE org_id = $1 AND report_id = $2`,
      [
        db.orgId,
        reportId,
        patch.status ?? null,
        patch.summary ? JSON.stringify(patch.summary) : null,
        patch.reason ?? null,
      ],
    );
  });
}

const ORDER_LINES_SQL = `
  SELECT o.order_id, o.order_date::text AS order_date,
         cu.customer_name, p.product_name,
         oi.quantity, (oi.quantity * oi.unit_price)::numeric(12,2)::text AS revenue
  FROM sales.orders o
  JOIN sales.customers cu ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
  JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  JOIN sales.products p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
  WHERE o.org_id = $1 AND o.order_date >= $2::date AND o.order_date < $3::date
  ORDER BY o.order_id, oi.product_id
  LIMIT $4 OFFSET $5`;

/**
 * Reads one year of order lines in pages and returns only the aggregated
 * summary - a Workflow step's result is saved, so it must stay small.
 */
export async function summarizeYear(db: DbConfig, year: number): Promise<ReportSummary> {
  return forTenant(tenantCtx(db), async (client) => {
    const pageSize = 200;
    let offset = 0;
    const lines: ReportLine[] = [];
    for (;;) {
      const page = await client.query<ReportLine & { revenue: string; quantity: number }>(
        ORDER_LINES_SQL,
        [db.orgId, `${year}-01-01`, `${year + 1}-01-01`, pageSize, offset],
      );
      for (const row of page.rows) {
        lines.push({ ...row, quantity: Number(row.quantity), revenue: Number(row.revenue) });
      }
      if (page.rows.length < pageSize) break;
      offset += pageSize;
    }
    return computeReportTotals(lines, year);
  });
}

/** Pure, so it is easy to test. Keeps small ranked lists for the model. */
export function computeReportTotals(lines: ReportLine[], year: number): ReportSummary {
  const months = new Map<string, { revenue: number; orders: Set<string> }>();
  const products = new Map<string, number>();
  const customers = new Map<string, number>();
  const orders = new Set<string>();
  let total = 0;

  for (const line of lines) {
    const month = line.order_date.slice(0, 7);
    const entry = months.get(month) ?? { revenue: 0, orders: new Set<string>() };
    entry.revenue += line.revenue;
    entry.orders.add(line.order_id);
    months.set(month, entry);
    products.set(line.product_name, (products.get(line.product_name) ?? 0) + line.revenue);
    customers.set(line.customer_name, (customers.get(line.customer_name) ?? 0) + line.revenue);
    orders.add(line.order_id);
    total += line.revenue;
  }

  const rank = (map: Map<string, number>, key: string) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, revenue]) => ({ [key]: name, revenue: revenue.toFixed(2) }));

  return {
    year,
    totalRevenue: total.toFixed(2),
    totalOrders: orders.size,
    byMonth: [...months.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, entry]) => ({
        month,
        revenue: entry.revenue.toFixed(2),
        orders: entry.orders.size,
      })),
    topProducts: rank(products, "product_name") as ReportSummary["topProducts"],
    topCustomers: rank(customers, "customer_name") as ReportSummary["topCustomers"],
  };
}

export interface PublishDecision {
  ok: boolean;
  reason?: string;
  approverRole?: string;
}

/**
 * The authority check right before publishing: the approver must still be an
 * admin of the company, and the person who started the run must still be a
 * member. A demotion or removal between approval and publish stops it.
 */
export async function decidePublish(
  authDb: D1Database,
  orgId: string,
  approverId: string | undefined,
  starterId: string,
): Promise<PublishDecision> {
  if (!approverId) return { ok: false, reason: "The approval carried no approver." };

  const approver = await authDb
    .prepare("SELECT role FROM member WHERE userId = ? AND organizationId = ? LIMIT 1")
    .bind(approverId, orgId)
    .first<{ role: string }>();
  if (!approver?.role) return { ok: false, reason: "The approver is no longer a member of this company." };
  if (approver.role !== "owner" && approver.role !== "admin") {
    return { ok: false, reason: `The approver is no longer an admin (role: ${approver.role}).`, approverRole: approver.role };
  }

  const starter = await authDb
    .prepare("SELECT role FROM member WHERE userId = ? AND organizationId = ? LIMIT 1")
    .bind(starterId, orgId)
    .first<{ role: string }>();
  if (!starter?.role) return { ok: false, reason: "The person who started the report is no longer a member." };

  return { ok: true, approverRole: approver.role };
}
