import type { Client } from "pg";
import { forTenant } from "../db/tenant";
import type { DbConfig } from "../db/queries";
import {
  dedupeKey,
  isEventType,
  type EventPayloads,
  type EventType,
  type TenantEvent,
} from "./events";

function tenantCtx(db: DbConfig) {
  return { connectionString: db.databaseUrl, orgId: db.orgId };
}

const EVENT_COLUMNS = `event_id::text AS event_id, event_type, org_id, payload, created_at::text AS created_at`;

const INSERT_EVENT_SQL = `
  INSERT INTO sales.event_outbox (org_id, event_id, event_type, dedupe_key, payload)
  VALUES ($1, $2, $3, $4, $5::jsonb)
  ON CONFLICT (org_id, event_type, dedupe_key) DO NOTHING
  RETURNING event_id::text AS event_id`;

const LIST_RECENT_EVENTS_SQL = `
  SELECT ${EVENT_COLUMNS}
  FROM sales.event_outbox
  WHERE org_id = $1
    AND ($2::timestamptz IS NULL OR created_at > $2::timestamptz)
  ORDER BY created_at DESC, event_id DESC
  LIMIT $3`;

const LOAD_EVENTS_SQL = `
  SELECT ${EVENT_COLUMNS}
  FROM sales.event_outbox
  WHERE org_id = $1 AND event_id = ANY($2::uuid[])`;

const UNPUBLISHED_EVENT_IDS_SQL = `
  SELECT event_id::text AS event_id
  FROM sales.event_outbox
  WHERE org_id = $1 AND published_at IS NULL
  ORDER BY created_at
  LIMIT $2`;

const MARK_PUBLISHED_SQL = `
  UPDATE sales.event_outbox
  SET published_at = now()
  WHERE org_id = $1 AND event_id = ANY($2::uuid[]) AND published_at IS NULL`;

const MONTHLY_REVENUE_SQL = `
  SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)::numeric(12,2)::text AS total
  FROM sales.orders o
  JOIN sales.order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
  WHERE o.org_id = $1
    AND date_trunc('month', o.order_date) = date_trunc('month', $2::date)`;

const SALES_THRESHOLD_SQL = `
  SELECT COALESCE(sales_threshold, 0)::numeric(12,2)::text AS threshold
  FROM sales.company_settings
  WHERE org_id = $1`;

interface OutboxRow {
  event_id: string;
  event_type: string;
  org_id: string;
  payload: unknown;
  created_at: string;
}

function toEvent(row: OutboxRow): TenantEvent {
  if (!isEventType(row.event_type)) {
    throw new Error(`Unknown event type in the outbox: ${row.event_type}`);
  }
  return {
    id: row.event_id,
    type: row.event_type,
    orgId: row.org_id,
    occurredAt: new Date(row.created_at).toISOString(),
    data: row.payload as EventPayloads[EventType],
  };
}

/**
 * Records one event in the same transaction as the change that caused it
 * (the transactional outbox pattern). If the transaction rolls back, no event
 * exists; if it commits, the event cannot be lost, even when the queue is down.
 * Returns the event id, or null when this fact was already recorded.
 */
export async function appendEvent<T extends EventType>(
  client: Client,
  orgId: string,
  type: T,
  data: EventPayloads[T],
): Promise<string | null> {
  const eventId = crypto.randomUUID();
  const res = await client.query<{ event_id: string }>(INSERT_EVENT_SQL, [
    orgId,
    eventId,
    type,
    dedupeKey(type, data),
    JSON.stringify(data),
  ]);
  return res.rows[0]?.event_id ?? null;
}

/**
 * Month-to-date revenue for one company, read inside the caller's tenant
 * transaction (so it sees the order that was just inserted).
 */
export async function monthlyRevenue(
  client: Client,
  orgId: string,
  orderDate: string,
): Promise<string> {
  const res = await client.query<{ total: string }>(MONTHLY_REVENUE_SQL, [orgId, orderDate]);
  return res.rows[0]?.total ?? "0.00";
}

/** The company's configured threshold; 0 means no threshold. */
export async function salesThreshold(client: Client, orgId: string): Promise<string> {
  const res = await client.query<{ threshold: string }>(SALES_THRESHOLD_SQL, [orgId]);
  return res.rows[0]?.threshold ?? "0.00";
}

/** The poll fallback: recent events for this company, newest first. */
export async function listRecentEvents(
  db: DbConfig,
  options: { limit?: number; since?: string } = {},
): Promise<TenantEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<OutboxRow>(LIST_RECENT_EVENTS_SQL, [
      db.orgId,
      options.since ?? null,
      limit,
    ]);
    return res.rows.map(toEvent);
  });
}

/** Loads the events named by a queue message, scoped to their company. */
export async function loadEvents(db: DbConfig, eventIds: string[]): Promise<TenantEvent[]> {
  if (eventIds.length === 0) return [];
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<OutboxRow>(LOAD_EVENTS_SQL, [db.orgId, eventIds]);
    return res.rows.map(toEvent);
  });
}

/** What a sweep should publish after a failed send or a scheduled pass. */
export async function unpublishedEventIds(db: DbConfig, limit = 50): Promise<string[]> {
  return forTenant(tenantCtx(db), async (client) => {
    const res = await client.query<{ event_id: string }>(UNPUBLISHED_EVENT_IDS_SQL, [
      db.orgId,
      limit,
    ]);
    return res.rows.map((row) => row.event_id);
  });
}

/** Marks events as handed to every subscriber. Retries are harmless (dedup by id). */
export async function markEventsPublished(db: DbConfig, eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  await forTenant(tenantCtx(db), async (client) => {
    await client.query(MARK_PUBLISHED_SQL, [db.orgId, eventIds]);
  });
}

/** SQL that the static tenant-filter test checks for an explicit org filter. */
export const EVENT_TENANT_SCOPED_SQL: { name: string; sql: string }[] = [
  { name: "events:list_recent", sql: LIST_RECENT_EVENTS_SQL },
  { name: "events:load", sql: LOAD_EVENTS_SQL },
  { name: "events:unpublished", sql: UNPUBLISHED_EVENT_IDS_SQL },
  { name: "events:mark_published", sql: MARK_PUBLISHED_SQL },
  { name: "events:monthly_revenue", sql: MONTHLY_REVENUE_SQL },
  { name: "events:sales_threshold", sql: SALES_THRESHOLD_SQL },
];
