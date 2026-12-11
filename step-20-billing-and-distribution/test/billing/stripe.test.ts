import { describe, expect, it } from "vitest";
import { signStripePayload, verifyStripeSignature } from "../../src/billing/stripe";

const SECRET = "whsec_test_only_not_a_real_key";
const BODY = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
const NOW = 1_800_000_000;

describe("Stripe webhook signatures", () => {
  it("accepts the signature Stripe would send", async () => {
    const signature = await signStripePayload(SECRET, NOW, BODY);
    const result = await verifyStripeSignature(BODY, `t=${NOW},v1=${signature}`, SECRET, {
      nowSeconds: NOW,
    });
    expect(result).toEqual({ ok: true });
  });

  it("rejects a body that changed after signing", async () => {
    const signature = await signStripePayload(SECRET, NOW, BODY);
    const tampered = BODY.replace("evt_1", "evt_2");
    const result = await verifyStripeSignature(tampered, `t=${NOW},v1=${signature}`, SECRET, {
      nowSeconds: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects the wrong secret", async () => {
    const signature = await signStripePayload("whsec_another", NOW, BODY);
    const result = await verifyStripeSignature(BODY, `t=${NOW},v1=${signature}`, SECRET, {
      nowSeconds: NOW,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an old signature (a replay)", async () => {
    const signature = await signStripePayload(SECRET, NOW - 3600, BODY);
    const result = await verifyStripeSignature(BODY, `t=${NOW - 3600},v1=${signature}`, SECRET, {
      nowSeconds: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/too old/i);
  });

  it("refuses when the header or the secret is missing", async () => {
    expect((await verifyStripeSignature(BODY, null, SECRET)).ok).toBe(false);
    expect((await verifyStripeSignature(BODY, `t=${NOW},v1=abc`, "")).ok).toBe(false);
  });
});
