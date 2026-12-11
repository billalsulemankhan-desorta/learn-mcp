import { describe, expect, it } from "vitest";
import { REPORT_APPROVAL_EVENT } from "../../src/workflows/events";

describe("workflow event names", () => {
  it("uses only characters Cloudflare accepts (no dot)", () => {
    // A dot in an event type is rejected at run time with
    // workflow.invalid_event_type, which is how approve_report failed.
    expect(REPORT_APPROVAL_EVENT).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(REPORT_APPROVAL_EVENT).not.toContain(".");
  });
});
