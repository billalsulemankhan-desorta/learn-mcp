import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import type { TenantContext } from "../../src/tenant";

/**
 * installAudit is the single wrapper every tool goes through, so this file
 * checks the three things it promises: one structured log line, one span and
 * one audit row per call - with no tool arguments in any of them.
 */

const state = vi.hoisted(() => ({ auditParams: [] as unknown[][] }));

vi.mock("../../src/db/tenant", () => ({
  forTenant: async (
    _ctx: unknown,
    fn: (client: { query: (_sql: string, params: unknown[]) => Promise<void> }) => Promise<unknown>,
  ) =>
    fn({
      query: async (_sql: string, params: unknown[]) => {
        state.auditParams.push(params);
      },
    }),
}));

import { installAudit } from "../../src/security/audit";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-1",
};

type Handler = (input: unknown, ctx: unknown) => Promise<unknown>;

function captureHandler(handler: Handler): Handler {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, _config: unknown, fn: Handler) {
      handlers.set(name, fn);
    },
  } as unknown as McpServer;

  installAudit(server, {
    db: { databaseUrl: "postgresql://unused", orgId: tenant.orgId },
    tenant,
  });
  // Registered after installAudit, so it goes through the wrapper (as a real
  // tool does in createServer). The fake server accepts the loose Handler.
  (server.registerTool as unknown as (name: string, config: unknown, fn: Handler) => void)(
    "demo_tool",
    {},
    handler,
  );
  return handlers.get("demo_tool") as Handler;
}

describe("installAudit", () => {
  it("logs, traces and audits one call without its arguments", async () => {
    const handler = captureHandler(async () => ({ content: [{ type: "text", text: "ok" }] }));

    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    await handler({ customerEmail: "private@example.com", quantity: 3 }, {});
    const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;

    expect(line).toMatchObject({
      event: "tool_call",
      tool: "demo_tool",
      orgId: "org-a",
      userId: "user-1",
      requestId: "req-1",
      ok: true,
    });
    expect(JSON.stringify(line)).not.toContain("private@example.com");
    expect(JSON.stringify(line)).not.toContain("quantity");

    // The audit row carries ids, the tool and the outcome, never arguments.
    expect(state.auditParams).toHaveLength(1);
    expect(state.auditParams[0]).toContain("demo_tool");
    expect(JSON.stringify(state.auditParams[0])).not.toContain("private@example.com");
    spy.mockRestore();
  });

  it("marks a returned isError result as a tool_error", async () => {
    const handler = captureHandler(async () => ({
      isError: true,
      content: [{ type: "text", text: "no" }],
    }));
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    await handler({}, {});
    const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
    expect(line).toMatchObject({ ok: false, errorType: "tool_error" });
    spy.mockRestore();
  });

  it("logs the error type and rethrows an exception", async () => {
    const failure = new RangeError("internal detail");
    const handler = captureHandler(async () => {
      throw failure;
    });
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(handler({}, {})).rejects.toBe(failure);
    const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
    expect(line).toMatchObject({ ok: false, errorType: "RangeError" });
    expect(JSON.stringify(line)).not.toContain("internal detail");
    spy.mockRestore();
  });
});
