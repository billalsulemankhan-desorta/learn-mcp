import type { TenantEvent } from "./events";

/**
 * Checks a webhook URL before the server ever fetches it.
 *
 * A webhook is a user-supplied URL, so it is an SSRF risk: without a check,
 * https://internal-admin/ or https://169.254.169.254/ would make the Worker
 * call something inside the network. The platform blocks some of this, but a
 * check here does not depend on where the Worker runs. Workers cannot resolve
 * DNS, so a hostname that resolves to a private address at request time is a
 * gap this check cannot fully close: never follow redirects, and keep the
 * delivery timeout short.
 */
export type WebhookCheck = { ok: true; url: URL } | { ok: false; reason: string };

function privateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true; // not a valid literal: refuse rather than guess
  }
  const [a, b] = parts;
  return (
    a === 0 || // "this" network
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local (cloud metadata lives here)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast and reserved
  );
}

function privateIpv6(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
  if (/^fe[89ab]/.test(value)) return true; // link-local
  if (value.startsWith("::ffff:")) return privateIpv4(value.slice(7));
  return false;
}

export function validateWebhookUrl(raw: string): WebhookCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "That is not a valid URL. Use an https:// address." };
  }

  if (url.protocol !== "https:") {
    return { ok: false, reason: "Webhook URLs must use https:// (never http:// or plain text)." };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "Do not put credentials in the URL; use a signed secret instead." };
  }

  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "[::1]"
  ) {
    return { ok: false, reason: "Webhook URLs must point at a public host, not a local or internal one." };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && privateIpv4(host)) {
    return { ok: false, reason: "Webhook URLs must not point at a private or link-local IP address." };
  }
  if (host.startsWith("[") && privateIpv6(host)) {
    return { ok: false, reason: "Webhook URLs must not point at a private or link-local IP address." };
  }

  return { ok: true, url };
}

/**
 * Sends one event to a checked webhook. Redirects are never followed
 * (`redirect: "manual"`), so a 3xx counts as a failed delivery, and the short
 * timeout keeps a slow endpoint from holding the queue message open.
 */
export async function postWebhook(
  url: URL,
  event: TenantEvent,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // Lets the receiver drop a retry of an event it already handled.
        "x-mcp-event-id": event.id,
        "x-mcp-event-type": event.type,
      },
      body: JSON.stringify(event),
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status >= 300 && response.status < 400) {
      return { ok: false, reason: "The webhook answered with a redirect, which is never followed." };
    }
    if (!response.ok) {
      return { ok: false, reason: `The webhook answered ${response.status}.` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
