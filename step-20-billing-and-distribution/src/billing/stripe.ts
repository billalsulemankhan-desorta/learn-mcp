import type { PlanId } from "./plans";

/**
 * A very small Stripe client: only what this server needs.
 *
 * Card details never pass through this code (or the chat): the server creates
 * a Checkout session and the user pays on Stripe's own page. The webhook is
 * the only way a payment changes the plan.
 */
export interface CheckoutSessionParams {
  orgId: string;
  planId: PlanId;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  customerId?: string | null;
}

export interface CheckoutSession {
  id: string;
  url: string;
}

export interface StripeClient {
  createCheckoutSession(params: CheckoutSessionParams): Promise<CheckoutSession>;
}

export interface StripeConfig {
  secretKey?: string;
  prices: Partial<Record<PlanId, string>>;
  apiBase?: string;
}

export function priceFor(config: StripeConfig, planId: PlanId): string | undefined {
  return config.prices[planId];
}

const DEFAULT_API_BASE = "https://api.stripe.com";

/**
 * The real client. It is never given a real key in this repo's tests: a test
 * injects a fake StripeClient, so no request leaves the machine.
 */
export function createStripeClient(
  config: StripeConfig & { secretKey: string },
  fetchImpl: typeof fetch = fetch,
): StripeClient {
  const apiBase = config.apiBase ?? DEFAULT_API_BASE;
  return {
    async createCheckoutSession(params) {
      const body = new URLSearchParams();
      body.set("mode", "subscription");
      body.set("line_items[0][price]", params.priceId);
      body.set("line_items[0][quantity]", "1");
      body.set("success_url", params.successUrl);
      body.set("cancel_url", params.cancelUrl);
      // Display only. The webhook never trusts this (or any metadata): it
      // finds the company from the session id this server stored in Neon.
      body.set("client_reference_id", params.orgId);
      if (params.customerId) body.set("customer", params.customerId);
      else if (params.customerEmail) body.set("customer_email", params.customerEmail);

      const response = await fetchImpl(`${apiBase}/v1/checkout/sessions`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.secretKey}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Stripe Checkout session failed (${response.status}): ${detail.slice(0, 300)}`);
      }
      const json = (await response.json()) as { id?: unknown; url?: unknown };
      if (typeof json.id !== "string" || typeof json.url !== "string") {
        throw new Error("Stripe returned a Checkout session without an id or url.");
      }
      return { id: json.id, url: json.url };
    },
  };
}

export type SignatureCheck = { ok: true } | { ok: false; reason: string };

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Compares two hex digests without an early exit, so timing leaks nothing. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) {
    diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return diff === 0;
}

/** The v1 signature Stripe would send: HMAC-SHA256 over "<timestamp>.<body>". */
export async function signStripePayload(
  secret: string,
  timestamp: number,
  payload: string,
): Promise<string> {
  return hmacSha256Hex(secret, `${timestamp}.${payload}`);
}

export interface VerifyOptions {
  /** Current time in seconds; injectable so a test can prove expiry. */
  nowSeconds?: number;
  toleranceSeconds?: number;
}

/**
 * Verifies the Stripe-Signature header over the raw request body.
 *
 * The body must be the exact bytes Stripe sent: parsing and re-serializing
 * JSON would change them and break the signature.
 */
export async function verifyStripeSignature(
  payload: string,
  header: string | null,
  secret: string,
  options: VerifyOptions = {},
): Promise<SignatureCheck> {
  if (!secret) return { ok: false, reason: "STRIPE_WEBHOOK_SECRET is not configured." };
  if (!header) return { ok: false, reason: "The request has no Stripe-Signature header." };

  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, value] = part.trim().split("=", 2);
    if (key === "t" && value) timestamp = Number(value);
    if (key === "v1" && value) signatures.push(value);
  }
  if (timestamp === undefined || !Number.isFinite(timestamp)) {
    return { ok: false, reason: "The Stripe-Signature header has no timestamp." };
  }
  if (signatures.length === 0) {
    return { ok: false, reason: "The Stripe-Signature header has no v1 signature." };
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSeconds ?? 300;
  if (Math.abs(nowSeconds - timestamp) > tolerance) {
    return { ok: false, reason: "The signature is too old (or from the future); the request may be a replay." };
  }

  const expected = await hmacSha256Hex(secret, `${timestamp}.${payload}`);
  if (!signatures.some((signature) => sameHex(signature, expected))) {
    return { ok: false, reason: "The signature does not match the body." };
  }
  return { ok: true };
}
