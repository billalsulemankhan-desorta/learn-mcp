/**
 * A second, explicit check of the token's claims, behind the SDK's auth guard.
 *
 * The SDK already verifies the signature and the resource. This check states
 * the rules in one readable place and refuses a token that is expired, has no
 * expiry, or was issued for a different server (its audience). It never trusts
 * `org_id` or `sub` from the token alone: the tenant context re-reads both in D1.
 */
export interface TokenRules {
  /** This server's resource URL, e.g. https://host/mcp. */
  resource: string;
  /** The auth server's issuer, when known. */
  issuer?: string;
  /** Injectable clock for tests. */
  nowMs?: number;
}

export interface TokenClaimsLike {
  aud?: unknown;
  exp?: unknown;
  iss?: unknown;
  [key: string]: unknown;
}

function audiencesFor(resource: string): string[] {
  const url = new URL(resource);
  const values = new Set([resource.replace(/\/+$/, ""), url.origin, `${url.origin}/mcp`]);
  return [...values];
}

function audienceIncludes(aud: unknown, resource: string): boolean {
  const allowed = audiencesFor(resource);
  const values = Array.isArray(aud) ? aud : [aud];
  return values.some((value) => typeof value === "string" && allowed.includes(value.replace(/\/+$/, "")));
}

/** Returns a list of problems; an empty list means the claims pass. */
export function tokenProblems(claims: TokenClaimsLike, rules: TokenRules): string[] {
  const problems: string[] = [];
  const now = (rules.nowMs ?? Date.now()) / 1000;

  if (!audienceIncludes(claims.aud, rules.resource)) {
    problems.push("`aud` does not name this MCP server.");
  }
  if (typeof claims.exp !== "number") {
    problems.push("`exp` is missing, so the token would never expire.");
  } else if (claims.exp <= now) {
    problems.push("the token has expired.");
  }
  if (rules.issuer && claims.iss !== rules.issuer) {
    problems.push("`iss` is not the auth server we trust.");
  }
  return problems;
}

/**
 * Never pass a user's token to another service: this server talks to Neon with
 * its own connector role. Kept as a check so a code review can see the rule.
 */
export function isTokenPassthrough(outboundHeaders: Record<string, string>): boolean {
  return Object.entries(outboundHeaders).some(
    ([name, value]) => name.toLowerCase() === "authorization" && /^bearer\s+/i.test(value),
  );
}
