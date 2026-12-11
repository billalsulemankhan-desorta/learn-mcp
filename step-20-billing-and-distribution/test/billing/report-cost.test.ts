import { describe, expect, it } from "vitest";
import { registerReportTools } from "../../src/tools/reports";
import { createConfirmationCodec } from "../../src/security/confirmations";
import type { TenantContext } from "../../src/tenant";
import { captureTools, fakeBilling, fakeToolContext } from "./fakes";

const SECRET = "test-request-state-secret-32-chars!";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-a",
  role: "owner",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-a",
};

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
  inputRequests?: Record<string, { method: string; params: { message: string; requestedSchema?: unknown } }>;
}

/**
 * On the free plan a year-end report (25 units of 50) is a large share of the
 * plan, so the server asks first - with a form that states the cost, not a
 * payment page: nothing is being paid.
 */
function reportTools() {
  const fake = fakeBilling(tenant, { plan: { planId: "free", status: "none" } });
  const tools = captureTools((server) => {
    registerReportTools(server, {
      // Never reached in these tests: every call stops at the confirmation.
      db: { databaseUrl: "postgresql://unused", orgId: tenant.orgId },
      tenant,
      workflow: {} as never,
      billing: fake.billing,
      confirmationCodec: createConfirmationCodec(SECRET, tenant),
    });
  });
  return { ...fake, tools };
}

describe("the cost confirmation for an expensive report", () => {
  it("states how much of the monthly limit the report will use", async () => {
    const { tools } = reportTools();

    const result = (await tools.get("start_sales_report")?.handler(
      { year: 2025 },
      fakeToolContext(),
    )) as ToolResult;

    const confirm = result.inputRequests?.confirm;
    expect(confirm?.method).toBe("elicitation/create");
    expect(confirm?.params.message).toContain("25 of your 50");
    expect(confirm?.params.message).toContain("50%");
    expect(confirm?.params.requestedSchema).toBeTruthy();
    // A form asking to confirm, never anything about payment.
    expect(JSON.stringify(result.inputRequests)).not.toMatch(/card|cvc|iban/i);
  });

  it("offers a sealed token for clients without elicitation", async () => {
    const { tools } = reportTools();
    const result = (await tools.get("start_sales_report")?.handler(
      { year: 2025, previewOnly: true },
      fakeToolContext(),
    )) as ToolResult;

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("confirmationToken:");
  });

  it("refuses a retry whose typed confirmation does not match", async () => {
    const { tools } = reportTools();
    const preview = (await tools.get("start_sales_report")?.handler(
      { year: 2025, previewOnly: true },
      fakeToolContext(),
    )) as ToolResult;
    const token = /confirmationToken: (\S+)/.exec(preview.content[0].text)?.[1];

    const result = (await tools.get("start_sales_report")?.handler(
      { year: 2025, confirmationToken: token },
      fakeToolContext({
        inputResponses: { confirm: { action: "accept", content: { confirm: "yes please" } } },
      }),
    )) as ToolResult;

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/did not match/i);
  });

  it("does not ask on a plan where the report is a small share", async () => {
    const fake = fakeBilling(tenant, { plan: { planId: "team", status: "active" } });
    const tools = captureTools((server) => {
      registerReportTools(server, {
        db: { databaseUrl: "postgresql://unused", orgId: tenant.orgId },
        tenant,
        workflow: {} as never,
        billing: fake.billing,
      });
    });

    // With no confirmation needed it goes on to the database, which is not
    // reachable here: the point is that it did not stop for a confirmation.
    await expect(
      tools.get("start_sales_report")?.handler({ year: 2025 }, fakeToolContext()),
    ).rejects.toThrow();
  });
});
