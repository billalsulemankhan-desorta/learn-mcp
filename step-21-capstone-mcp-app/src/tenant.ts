import type { D1Database } from "@cloudflare/workers-types";

/**
 * Everything one request knows about the company it acts for.
 * It is resolved once, from the verified token plus the database,
 * and passed to every tool, resource and prompt. Never from tool input.
 *
 * This deployment serves every company from shared Neon tables guarded by
 * row-level security (TENANCY.md explains the decision). A dedicated database
 * per company is a documented option, not a feature of this product.
 */
export interface TenantContext {
  orgId: string;
  userId: string;
  /** Better Auth's member role: owner | admin | member. */
  role: string;
  requestId: string;
}

/**
 * The company and user carried with background work (queue messages, and
 * anything else added later). A handler re-checks it before acting, because
 * membership may have changed since the work was queued.
 */
export interface TenantEnvelope {
  orgId: string;
  userId: string;
  requestId: string;
}

/** The subset of verified JWT claims this server relies on. */
export interface VerifiedTokenClaims {
  sub?: unknown;
  org_id?: unknown;
  [key: string]: unknown;
}

export type TenantResolution =
  | { ok: true; ctx: TenantContext }
  | { ok: false; reason: string };

/**
 * Resolves { orgId, userId, role } for one request.
 *
 * The company comes only from the verified token. Membership and role are
 * re-read from D1 on every request, so a removed member or demoted admin
 * loses access on the very next call, even while their token is still valid.
 */
export async function resolveTenantContext(
  db: D1Database,
  claims: VerifiedTokenClaims,
  requestId: string = crypto.randomUUID(),
): Promise<TenantResolution> {
  const userId = typeof claims.sub === "string" ? claims.sub : undefined;
  const orgId = typeof claims.org_id === "string" ? claims.org_id : undefined;

  if (!userId || !orgId) {
    return { ok: false, reason: "The access token is missing a user or company." };
  }

  const row = await db
    .prepare(
      `SELECT role
       FROM member
       WHERE userId = ? AND organizationId = ?
       LIMIT 1`,
    )
    .bind(userId, orgId)
    .first<{ role: string }>();

  if (!row?.role) {
    return { ok: false, reason: "You are not a member of this company." };
  }

  return {
    ok: true,
    ctx: { orgId, userId, role: row.role, requestId },
  };
}

/**
 * Re-checks a background envelope against the database right before a
 * consequential action. Returns a fresh context, or a reason to stop.
 */
export async function resolveTenantEnvelope(
  db: D1Database,
  envelope: TenantEnvelope,
): Promise<TenantResolution> {
  return resolveTenantContext(
    db,
    { sub: envelope.userId, org_id: envelope.orgId },
    envelope.requestId,
  );
}

/** Company-scoped names for KV keys, Durable Objects, caches and logs. */
export function tenantKey(
  ctx: Pick<TenantContext, "orgId">,
  ...parts: (string | number)[]
): string {
  return ["org", ctx.orgId, ...parts].join(":");
}

/** One Durable Object per user in a company, never named from tool input. */
export function tenantObjectName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
  return `org:${ctx.orgId}:user:${ctx.userId}`;
}

/** The tenant part of any background message, task or event. */
export function tenantEnvelope(ctx: TenantContext): TenantEnvelope {
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId };
}

/**
 * The inventory-domain role, mapped from Better Auth's member role as little
 * as possible: owner and admin are a "manager", member is "staff".
 * Every tool talks about manager/staff; the raw role stays in the token and D1.
 */
export type InventoryRole = "manager" | "staff";

export function inventoryRole(role: string): InventoryRole {
  return role === "owner" || role === "admin" ? "manager" : "staff";
}

export function isManager(role: string): boolean {
  return inventoryRole(role) === "manager";
}
