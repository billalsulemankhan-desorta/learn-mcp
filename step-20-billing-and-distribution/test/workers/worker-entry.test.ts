import { exports, env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

/**
 * Tests that run inside the Workers runtime (workerd), with the real bindings
 * from wrangler.jsonc. `exports.default` is the Worker itself; `env` holds the
 * same bindings a deployed request sees (locally emulated by Miniflare).
 */
type WorkerEntry = {
  fetch: (request: Request) => Promise<Response> | Response;
};

function worker(): WorkerEntry {
  return (exports as unknown as { default: WorkerEntry }).default;
}

describe("the Worker entrypoint in the Workers runtime", () => {
  it("answers /health without touching the database", async () => {
    const response = await worker().fetch(new Request("https://example.com/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, step: "20" });
  });

  it("serves the sign-in page as HTML", async () => {
    const response = await worker().fetch(new Request("https://example.com/sign-in"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html.toLowerCase()).toContain("sign in");
  });

  it("refuses /mcp without a bearer token", async () => {
    const response = await worker().fetch(
      new Request("https://example.com/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    // The OAuth guard answers with a challenge (401), never a tool result.
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBeTruthy();
  });

  it("refuses a Stripe webhook without a valid signature", async () => {
    const response = await worker().fetch(
      new Request("https://example.com/billing/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "evt_1", type: "checkout.session.completed" }),
      }),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { received: boolean };
    // Nothing was read from the database: the signature is checked first.
    expect(body.received).toBe(false);
  });

  it("has this Worker's own bindings, not another step's", () => {
    // The names come from wrangler.jsonc; a copy that forgot to rename would fail here.
    expect(env.learn_mcp_step_20_auth).toBeTruthy();
    expect(env.SETTINGS).toBeTruthy();
    expect(env.USER_STATE).toBeTruthy();
    expect(env.COMPANY_USAGE).toBeTruthy();
    expect(env.EVENT_QUEUE).toBeTruthy();
    expect(env.SALES_REPORT).toBeTruthy();
  });
});
