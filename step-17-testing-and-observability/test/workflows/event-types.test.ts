import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPORT_APPROVAL_EVENT } from "../../src/workflows/events";

const source = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

describe("workflow event names", () => {
  it("uses only characters Cloudflare accepts (no dot)", () => {
    // A dot in an event type is rejected at run time with
    // workflow.invalid_event_type, which is how approve_report failed.
    expect(REPORT_APPROVAL_EVENT).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(REPORT_APPROVAL_EVENT).not.toContain(".");
  });

  // The sender and the waiter must share the constant, not two literals
  // that can drift apart (steps 15, 16 and 17 were copied with "report.approved" in both).
  it.each([
    ["src/workflows/sales-report.ts", "waitForEvent"],
    ["src/tools/reports.ts", "sendEvent"],
  ])("%s passes REPORT_APPROVAL_EVENT to %s", (file, call) => {
    const text = source(file);
    expect(text).toContain(call);
    expect(text).toMatch(/type:\s*REPORT_APPROVAL_EVENT/);
    expect(text).not.toMatch(/type:\s*["'`]report\.approved["'`]/);
  });
});
