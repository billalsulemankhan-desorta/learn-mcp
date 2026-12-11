import { describe, expect, it } from "vitest";
import { inputRequired } from "@modelcontextprotocol/server";
import { installPlanGate } from "../../src/billing/gate";
import type { TenantContext } from "../../src/tenant";
import { captureTools, fakeBilling, fakeToolContext } from "./fakes";

const tenant: TenantContext = {
  orgId: "org-a",
  userId: "user-a",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-a",
};

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

describe("the plan gate on every tool call", () => {
  it("counts a call against the company's month", async () => {
    const { billing, usage } = fakeBilling(tenant, { plan: { planId: "pro", status: "active" } });
    const tools = captureTools((server) => {
      installPlanGate(server, billing);
      server.registerTool("list_orders", { description: "read" } as never, (async () => ({
        content: [{ type: "text", text: "ok" }],
      })) as never);
    });

    await tools.get("list_orders")?.handler({}, fakeToolContext());
    const snapshot = await usage.snapshot("2026-12", 1000);
    expect(snapshot.used).toBe(1);
  });

  it("refuses a call at the limit, before the tool runs, with an upgrade link", async () => {
    const { billing } = fakeBilling(tenant, { plan: { planId: "free", status: "none" } });
    // Use the whole free allowance.
    await billing.usage.take("2026-12", 50, 50);

    let ran = false;
    const tools = captureTools((server) => {
      installPlanGate(server, billing);
      server.registerTool("create_order", { description: "write" } as never, (async () => {
        ran = true;
        return { content: [{ type: "text", text: "created" }] };
      }) as never);
    });

    const result = (await tools.get("create_order")?.handler({}, fakeToolContext())) as ToolResult;
    expect(ran).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Monthly limit reached");
    // The link is a Stripe Checkout URL, created for this company.
    expect(result.content[0].text).toContain("https://checkout.stripe.test/");
  });

  it("keeps the plan tools reachable when the limit is reached", async () => {
    const { billing } = fakeBilling(tenant, { plan: { planId: "free", status: "none" } });
    await billing.usage.take("2026-12", 50, 50);

    const tools = captureTools((server) => {
      installPlanGate(server, billing);
      server.registerTool("get_my_plan", { description: "plan" } as never, (async () => ({
        content: [{ type: "text", text: "your plan" }],
      })) as never);
      server.registerTool("upgrade_plan", { description: "upgrade" } as never, (async () => ({
        content: [{ type: "text", text: "checkout" }],
      })) as never);
    });

    for (const name of ["get_my_plan", "upgrade_plan"]) {
      const result = (await tools.get(name)?.handler({}, fakeToolContext())) as ToolResult;
      expect(result.isError).toBeFalsy();
    }
  });

  it("gives the reservation back when a call stops for confirmation", async () => {
    const { billing, usage } = fakeBilling(tenant, { plan: { planId: "pro", status: "active" } });
    const tools = captureTools((server) => {
      installPlanGate(server, billing);
      server.registerTool("start_sales_report", { description: "costly" } as never, (async () =>
        inputRequired({
          requestState: "sealed",
          inputRequests: {
            confirm: inputRequired.elicit({
              message: "confirm?",
              requestedSchema: { type: "object", properties: {} } as never,
            }),
          },
        })) as never);
    });

    await tools.get("start_sales_report")?.handler({}, fakeToolContext());
    const snapshot = await usage.snapshot("2026-12", 1000);
    expect(snapshot.used).toBe(0);
  });

  it("counts each company in its own counter", async () => {
    const a = fakeBilling({ ...tenant, orgId: "org-a" });
    const b = fakeBilling({ ...tenant, orgId: "org-b", userId: "user-b" });
    for (const fake of [a, b]) {
      const tools = captureTools((server) => {
        installPlanGate(server, fake.billing);
        server.registerTool("list_orders", { description: "read" } as never, (async () => ({
          content: [{ type: "text", text: "ok" }],
        })) as never);
      });
      await tools.get("list_orders")?.handler({}, fakeToolContext());
    }
    // Company A spent five calls, B one: A's usage never touches B.
    for (let call = 0; call < 4; call++) {
      await a.usage.take("2026-12", 1, 1000);
    }
    expect((await a.usage.snapshot("2026-12", 1000)).used).toBe(5);
    expect((await b.usage.snapshot("2026-12", 1000)).used).toBe(1);
  });
});
