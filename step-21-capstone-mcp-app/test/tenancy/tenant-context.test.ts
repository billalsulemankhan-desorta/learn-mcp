import { afterEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import {
  inventoryRole,
  isManager,
  resolveTenantContext,
  resolveTenantEnvelope,
  tenantEnvelope,
  tenantKey,
  tenantObjectName,
  type TenantContext,
} from "../../src/tenant";

function fakeD1(row: { role: string } | null): D1Database {
  return {
    prepare() {
      return {
        bind() {
          return { first: async () => row };
        },
      };
    },
  } as unknown as D1Database;
}

const ctxA: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "admin",
  requestId: "req-1",
};

afterEach(() => vi.restoreAllMocks());

describe("tenant-scoped helpers", () => {
  it("builds company-scoped KV keys", () => {
    expect(tenantKey(ctxA, "settings")).toBe("org:org-a:settings");
    expect(tenantKey(ctxA, "note", 42)).toBe("org:org-a:note:42");
    expect(tenantKey({ orgId: "org-a" }, "settings")).not.toBe(
      tenantKey({ orgId: "org-b" }, "settings"),
    );
  });

  it("names Durable Objects from the company and user", () => {
    expect(tenantObjectName(ctxA)).toBe("org:org-a:user:user-1");
  });

  it("builds a tenant envelope for background work", () => {
    expect(tenantEnvelope(ctxA)).toEqual({
      orgId: "org-a",
      userId: "user-1",
      requestId: "req-1",
    });
  });

  it("maps Better Auth roles to the inventory domain in one place", () => {
    expect(inventoryRole("owner")).toBe("manager");
    expect(inventoryRole("admin")).toBe("manager");
    expect(inventoryRole("member")).toBe("staff");
    expect(isManager("admin")).toBe(true);
    expect(isManager("member")).toBe(false);
  });
});

describe("resolving the tenant context", () => {
  it("refuses a token with no company", async () => {
    const result = await resolveTenantContext(fakeD1(null), { sub: "user-1" });
    expect(result.ok).toBe(false);
  });

  it("refuses a company the user does not belong to (no switching)", async () => {
    const result = await resolveTenantContext(fakeD1(null), {
      sub: "user-1",
      org_id: "org-b",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/not a member/i);
  });

  it("reads the role from the database on every request", async () => {
    const result = await resolveTenantContext(fakeD1({ role: "admin" }), {
      sub: "user-1",
      org_id: "org-a",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ctx).toMatchObject({ orgId: "org-a", userId: "user-1", role: "admin" });
    }
  });

  it("refuses a removed member even while the token is still valid", async () => {
    // The member row is gone, so the query returns nothing.
    const result = await resolveTenantContext(fakeD1(null), {
      sub: "user-removed",
      org_id: "org-a",
    });
    expect(result.ok).toBe(false);
  });

  it("treats a demoted admin as staff (manager tools refuse)", async () => {
    const result = await resolveTenantContext(fakeD1({ role: "member" }), {
      sub: "user-1",
      org_id: "org-a",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ctx.role).toBe("member");
      expect(isManager(result.ctx.role)).toBe(false);
    }
  });

  it("re-checks an envelope and keeps its request id", async () => {
    const result = await resolveTenantEnvelope(fakeD1({ role: "member" }), {
      orgId: "org-a",
      userId: "user-1",
      requestId: "req-9",
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.ctx.requestId).toBe("req-9");
  });
});
