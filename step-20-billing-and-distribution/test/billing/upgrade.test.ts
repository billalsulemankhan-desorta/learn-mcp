import { describe, expect, it } from "vitest";
import { registerBillingTools } from "../../src/tools/billing";
import { createConfirmationCodec } from "../../src/security/confirmations";
import type { TenantContext } from "../../src/tenant";
import { captureTools, fakeBilling, fakeToolContext } from "./fakes";

const SECRET = "test-request-state-secret-32-chars!";

const admin: TenantContext = {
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
  structuredContent?: Record<string, unknown>;
  requestState?: string;
  inputRequests?: Record<string, Record<string, unknown>>;
}

function billingTools(tenant: TenantContext) {
  const fake = fakeBilling(tenant);
  const tools = captureTools((server) => {
    registerBillingTools(server, {
      billing: fake.billing,
      confirmationCodec: createConfirmationCodec(SECRET, tenant),
    });
  });
  return { ...fake, tools };
}

describe("the plan tools", () => {
  it("shows the plan, the limit and this month's usage", async () => {
    const { tools, usage } = billingTools(admin);
    await usage.take("2026-12", 3, 1000);

    const result = (await tools.get("get_my_plan")?.handler({}, fakeToolContext())) as ToolResult;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      planId: "free",
      month: "2026-12",
      limit: 50,
      used: 3,
      remaining: 47,
    });
  });

  it("refuses a member's upgrade before calling Stripe", async () => {
    const member = { ...admin, role: "member" };
    const { tools, stripe } = billingTools(member);

    const result = (await tools.get("upgrade_plan")?.handler(
      { plan: "pro" },
      fakeToolContext(),
    )) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Forbidden (403)");
    expect(stripe.calls).toHaveLength(0);
  });

  it("asks an admin to pay through a URL elicitation, never a form", async () => {
    const { tools, stripe } = billingTools(admin);

    const result = (await tools.get("upgrade_plan")?.handler(
      { plan: "pro" },
      fakeToolContext(),
    )) as ToolResult;

    expect(stripe.calls).toHaveLength(1);
    expect(result.requestState).toBeTruthy();
    const checkout = result.inputRequests?.checkout as unknown as {
      method: string;
      params: { mode: string; url: string; requestedSchema?: unknown };
    };
    expect(checkout.method).toBe("elicitation/create");
    expect(checkout.params.mode).toBe("url");
    expect(checkout.params.url).toBe("https://checkout.stripe.test/1");
    // A URL request carries no schema to type card details into.
    expect(checkout.params.requestedSchema).toBeUndefined();
    expect(JSON.stringify(result.inputRequests)).not.toContain("card");
  });

  it("treats the plan as changed only after the webhook, and accepts a sealed retry", async () => {
    const { tools, store } = billingTools(admin);

    const preview = (await tools.get("upgrade_plan")?.handler(
      { plan: "pro", previewOnly: true },
      fakeToolContext(),
    )) as ToolResult;
    expect(preview.structuredContent?.checkoutUrl).toBe("https://checkout.stripe.test/1");

    const token = /requestToken: (\S+)/.exec(preview.content[0].text)?.[1];
    expect(token).toBeTruthy();

    const retry = (await tools.get("upgrade_plan")?.handler(
      { plan: "pro", requestToken: token },
      fakeToolContext(),
    )) as ToolResult;

    // Stripe has not confirmed anything: the company is still on free.
    expect(retry.structuredContent).toMatchObject({ planId: "free", changed: false });
    expect((await store.getPlan(admin.orgId)).planId).toBe("free");
  });

  it("refuses a token sealed for another company", async () => {
    const other = { ...admin, orgId: "org-b", userId: "user-b" };
    const otherTools = billingTools(other);
    const preview = (await otherTools.tools.get("upgrade_plan")?.handler(
      { plan: "pro", previewOnly: true },
      fakeToolContext(),
    )) as ToolResult;
    const token = /requestToken: (\S+)/.exec(preview.content[0].text)?.[1];

    const mine = billingTools(admin);
    const result = (await mine.tools.get("upgrade_plan")?.handler(
      { plan: "pro", requestToken: token },
      fakeToolContext(),
    )) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/another user or company/i);
  });

  it("says what to configure when Stripe is not set up", async () => {
    const fake = fakeBilling(admin);
    const tools = captureTools((server) => {
      registerBillingTools(server, {
        billing: { ...fake.billing, stripe: undefined },
        confirmationCodec: createConfirmationCodec(SECRET, admin),
      });
    });
    const result = (await tools.get("upgrade_plan")?.handler(
      { plan: "pro" },
      fakeToolContext(),
    )) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("STRIPE_SECRET_KEY");
  });

  it("hides the upgrade link when the listing may not sell (ChatGPT)", async () => {
    const fake = fakeBilling(admin, { upgradeLinks: false });
    const tools = captureTools((server) => {
      registerBillingTools(server, { billing: fake.billing });
    });
    const result = (await tools.get("get_my_plan")?.handler({}, fakeToolContext())) as ToolResult;
    expect(result.structuredContent).toMatchObject({
      upgrade: { planId: "pro", url: null },
      upgradeLinks: false,
    });
    expect(fake.stripe.calls).toHaveLength(0);
  });
});
