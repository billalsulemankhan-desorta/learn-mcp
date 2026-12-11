import type { TenantContext } from "../tenant";

/**
 * Per-tool scopes: the least a tool needs, mapped from the user's role.
 *
 * The token carries a scope string when the auth server issues one, but the
 * role in D1 is re-read on every request, so a demotion applies immediately.
 * Scopes here are derived from that fresh role, not from the token alone.
 */
export const SCOPES = [
  "sales:read",
  "sales:write",
  "events:manage",
  "admin",
] as const;

export type Scope = (typeof SCOPES)[number];

/** Least privilege: a member can read and manage their own events; an admin writes. */
export function scopesForRole(role: string): Scope[] {
  if (role === "owner" || role === "admin") {
    return ["sales:read", "sales:write", "events:manage", "admin"];
  }
  return ["sales:read", "events:manage"];
}

export type ScopeCheck =
  | { ok: true }
  | { ok: false; result: { isError: true; content: { type: "text"; text: string }[] } };

/** The per-tool check. It runs before any database access. */
export function requireScope(tenant: Pick<TenantContext, "role">, tool: string, scope: Scope): ScopeCheck {
  if (scopesForRole(tenant.role).includes(scope)) return { ok: true };
  return {
    ok: false,
    result: {
      isError: true,
      content: [
        {
          type: "text",
          text:
            `Forbidden (403): ${tool} requires the "${scope}" scope. ` +
            `Your role in this company is "${tenant.role}".`,
        },
      ],
    },
  };
}
