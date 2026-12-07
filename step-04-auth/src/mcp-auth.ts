import type { D1Database } from "@cloudflare/workers-types";
import { createAuth, type AuthEnv } from "./auth";

export interface McpAuthContext {
  userId: string;
  orgId: string;
  role: string;
}

export async function authenticateMcpRequest(
  request: Request,
  env: AuthEnv & { learn_mcp_step_04_auth: D1Database }
): Promise<{ ok: true; ctx: McpAuthContext } | { ok: false; response: Response }> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    const baseUrl = new URL(request.url).origin;
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
        },
      }),
    };
  }

  const auth = createAuth(env);
  const sessionResult = await auth.api.getSession({
    headers: request.headers,
  });

  const userId = sessionResult?.user?.id;
  if (!userId) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Invalid or expired token" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  const sessionData = sessionResult.session as Record<string, unknown> | undefined;
  const headerOrgId = request.headers.get("x-organization-id") ?? undefined;
  const orgId =
    headerOrgId ??
    (typeof sessionData?.activeOrganizationId === "string"
      ? sessionData.activeOrganizationId
      : undefined);

  if (!orgId) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Organization context is required" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  const membership = await env.learn_mcp_step_04_auth
    .prepare("SELECT role FROM member WHERE userId = ? AND organizationId = ? LIMIT 1")
    .bind(userId, orgId)
    .first<{ role: string }>();

  if (!membership?.role) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ error: "Forbidden: not a member of this organization" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      }),
    };
  }

  return {
    ok: true,
    ctx: {
      userId,
      orgId,
      role: membership.role,
    },
  };
}