import type { TenantContext } from "../tenant";
import { inventoryRole } from "../tenant";

/**
 * Per-tool scopes: the least a tool needs, mapped from the user's role.
 *
 * The role in D1 is re-read on every request, so a demotion applies
 * immediately. Scopes here are derived from that fresh role, not from the
 * token alone. The inventory domain speaks of manager and staff; the mapping
 * lives in one place (src/tenant.ts).
 */
export const SCOPES = ["inventory:read", "inventory:write", "purchasing:approve", "admin"] as const;

export type Scope = (typeof SCOPES)[number];

/** Least privilege: staff read and receive stock; managers also approve and administer. */
export function scopesForRole(role: string): Scope[] {
  if (inventoryRole(role) === "manager") {
    return ["inventory:read", "inventory:write", "purchasing:approve", "admin"];
  }
  return ["inventory:read", "inventory:write"];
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
            `Your role in this company is "${inventoryRole(tenant.role)}".`,
        },
      ],
    },
  };
}
