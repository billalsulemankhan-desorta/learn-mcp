import type { D1Database } from "@cloudflare/workers-types";

/**
 * How a company's data is isolated:
 * - "shared": shared tables guarded by row-level security (the default)
 * - "enterprise": the company's own Neon database behind its own Hyperdrive
 */
export type TenantTier = "shared" | "enterprise";

/**
 * Everything one request knows about the company it acts for.
 * It is resolved once, from the verified token plus the database,
 * and passed to every tool, resource and prompt. Never from tool input.
 */
export interface TenantContext {
  orgId: string;
  userId: string;
  role: string;
  tier: TenantTier;
  /** Which Hyperdrive binding holds this company's business data. */
  databaseBinding: string;
  requestId: string;
}

/**
 * The company and user carried with background work (queue messages,
 * Workflow parameters, tasks and events). A handler re-checks it before
 * acting, because membership may have changed since the work was queued.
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
 * Resolves { orgId, userId, role, tier } for one request.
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
      `SELECT m.role AS role,
              COALESCE(t.tier, 'shared') AS tier,
              COALESCE(t.database_binding, 'HYPERDRIVE') AS database_binding
       FROM member m
       LEFT JOIN tenants t ON t.org_id = m.organizationId
       WHERE m.userId = ? AND m.organizationId = ?
       LIMIT 1`,
    )
    .bind(userId, orgId)
    .first<{ role: string; tier: string; database_binding: string }>();

  if (!row?.role) {
    return { ok: false, reason: "You are not a member of this company." };
  }

  return {
    ok: true,
    ctx: {
      orgId,
      userId,
      role: row.role,
      tier: row.tier === "enterprise" ? "enterprise" : "shared",
      databaseBinding: row.database_binding,
      requestId,
    },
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

/**
 * One Durable Object per company (the usage counter), named org:<orgId>.
 * Company-wide state has no user in its name: every member of the company
 * must reach the same counter.
 */
export function tenantCompanyObjectName(ctx: Pick<TenantContext, "orgId">): string {
  return `org:${ctx.orgId}`;
}

/** The tenant part of any background message, Workflow run, task or event. */
export function tenantEnvelope(ctx: TenantContext): TenantEnvelope {
  return { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId };
}

/** Owners and admins may use admin-only tools; members may not. */
export function isCompanyAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}
