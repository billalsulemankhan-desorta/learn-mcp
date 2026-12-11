import { afterEach, describe, expect, it, vi } from "vitest";
import { errorType, logToolCall, tenantAttributes, withSpan } from "../../src/observability";

describe("observability helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes one JSON line with ids and a duration, and no tool arguments", () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });

    logToolCall({
      tool: "get_stock_levels",
      orgId: "org-a",
      userId: "user-1",
      requestId: "req-1",
      ok: true,
      durationMs: 12,
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(parsed).toEqual({
      event: "tool_call",
      tool: "get_stock_levels",
      orgId: "org-a",
      userId: "user-1",
      requestId: "req-1",
      ok: true,
      durationMs: 12,
    });
  });

  it("labels an error by type, never by its message", () => {
    expect(errorType(new RangeError("a secret detail"))).toBe("RangeError");
    expect(errorType("boom")).toBe("Error");
    expect(errorType(undefined)).toBe("UnknownError");
  });

  it("keeps span attributes to ids", () => {
    expect(
      tenantAttributes({ orgId: "org-a", userId: "user-1", requestId: "req-1" }),
    ).toEqual({
      "tenant.org_id": "org-a",
      "tenant.user_id": "user-1",
      "request.id": "req-1",
    });
  });

  it("returns the value of a span and rethrows the original error", async () => {
    await expect(withSpan("test.ok", { "test.value": 1 }, async () => 42)).resolves.toBe(42);

    const failure = new Error("boom");
    await expect(
      withSpan("test.fail", {}, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});
