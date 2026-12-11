import { createRequestStateCodec, type RequestStateCodec } from "@modelcontextprotocol/server";

/**
 * Sealed confirmations.
 *
 * A stateless server asks for approval, the client retries with the answer and
 * the server's `requestState`, and that state is attacker-controlled input on
 * re-entry. The SDK codec signs it with HMAC-SHA256, adds an expiry and binds it
 * to a value we choose. We bind it to the company and user, and put the tool and
 * a hash of its arguments inside the signed payload: so a retry from another
 * user or company, for another tool, with changed arguments, or after the
 * expiry is refused.
 */
export interface ConfirmationPayload {
  tool: string;
  argsHash: string;
  /** The word the user must type, e.g. the order id. */
  word: string;
}

export interface Principal {
  orgId: string;
  userId: string;
}

export type ConfirmationCodec = RequestStateCodec<ConfirmationPayload>;

export function createConfirmationCodec(
  secret: string | undefined,
  principal: Principal,
  ttlSeconds = 300,
): ConfirmationCodec {
  if (!secret || secret.length < 32) {
    throw new Error(
      "REQUEST_STATE_SECRET is missing or shorter than 32 characters. Set it with `wrangler secret put`.",
    );
  }
  return createRequestStateCodec<ConfirmationPayload>({
    key: secret,
    ttlSeconds,
    // The SDK only binds what we give it: company and user, never the tool alone.
    bind: () => `${principal.orgId}\u0000${principal.userId}`,
  });
}

/** Deterministic JSON, so the same arguments always hash the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
  return `{${entries.join(",")}}`;
}

export async function argsHash(args: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(args));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type ConfirmationCheck = { ok: true } | { ok: false; reason: string };

/** Compares the verified payload with what this call is about to do. */
export function checkConfirmation(
  state: ConfirmationPayload | undefined,
  expected: ConfirmationPayload,
): ConfirmationCheck {
  if (!state) {
    return { ok: false, reason: "This action needs a confirmation, and none was returned." };
  }
  if (state.tool !== expected.tool) {
    return { ok: false, reason: "The confirmation was issued for a different tool." };
  }
  if (state.argsHash !== expected.argsHash) {
    return { ok: false, reason: "The arguments changed since the confirmation was issued." };
  }
  if (state.word !== expected.word) {
    return { ok: false, reason: "The typed confirmation did not match." };
  }
  return { ok: true };
}
