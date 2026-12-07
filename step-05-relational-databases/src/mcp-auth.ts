import type { D1Database } from "@cloudflare/workers-types";

/**
 * Identity resolved from a verified MCP access token, plus the role read from
 * D1 on every request. Never build this from tool arguments.
 */
export interface McpAuthContext {
  userId: string;
  orgId: string;
  role: string;
}

/** The subset of verified JWT claims this server relies on. */
export interface VerifiedTokenClaims {
  sub?: unknown;
  org_id?: unknown;
  [key: string]: unknown;
}

export type AuthResolution =
  | { ok: true; ctx: McpAuthContext }
  | { ok: false; reason: string };

/**
 * Reads the user and company from the verified token, then re-checks the
 * membership row in D1. A user removed from (or demoted in) a company sees the
 * change on the very next request.
 */
export async function resolveAuthContext(
  db: D1Database,
  claims: VerifiedTokenClaims,
): Promise<AuthResolution> {
  const userId = typeof claims.sub === "string" ? claims.sub : undefined;
  const orgId = typeof claims.org_id === "string" ? claims.org_id : undefined;

  if (!userId || !orgId) {
    return { ok: false, reason: "The access token is missing a user or company." };
  }

  const membership = await db
    .prepare(
      `SELECT role FROM member
       WHERE userId = ? AND organizationId = ?
       LIMIT 1`,
    )
    .bind(userId, orgId)
    .first<{ role: string }>();

  if (!membership?.role) {
    return { ok: false, reason: "You are not a member of this company." };
  }

  return {
    ok: true,
    ctx: {
      userId,
      orgId,
      role: membership.role,
    },
  };
}

/** Owners and admins may use admin-only tools; members may not. */
export function isCompanyAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}
