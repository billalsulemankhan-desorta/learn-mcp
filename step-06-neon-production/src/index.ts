import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import type { D1Database } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { resolveConnectionString } from "./db/pg";
import { resolveAuthContext } from "./mcp-auth";
import { consentPage, signInPage } from "./pages";
import { createServer } from "./server";

export interface Env {
  learn_mcp_step_06_auth: D1Database;
  // The Worker reaches Neon through Hyperdrive only. Wrangler supplies the
  // binding (and, in local dev, its local connection string).
  HYPERDRIVE?: { connectionString: string };
  // Local scripts and tests only; not used in the deployed Worker.
  DATABASE_URL?: string;
  // Wrangler secrets; local values live in .dev.vars (never committed).
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
}

function jsonRpcError(message: string, status: number): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32003, message },
      id: null,
    }),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Health check (no DB touch) so deploys are easy to verify.
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, step: "06" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    const baseUrl = (env.BETTER_AUTH_URL ?? url.origin).replace(/\/+$/, "");

    // The two pages Better Auth redirects users to during the OAuth flow.
    if (url.pathname === "/sign-in") {
      return signInPage(request);
    }

    if (!env.BETTER_AUTH_SECRET) {
      return new Response("BETTER_AUTH_SECRET is not configured for this Worker.", {
        status: 500,
      });
    }

    const auth = createAuth(env, baseUrl);

    if (url.pathname === "/consent") {
      return consentPage(request, auth);
    }

    if (url.pathname !== "/mcp") {
      // Better Auth owns /api/auth/* and the OAuth discovery documents.
      return auth.handler(request);
    }

    const resource = `${baseUrl}/mcp`;
    const protectedMcp = requireMcpAuth(
      auth,
      async (mcpRequest, claims) => {
        const resolution = await resolveAuthContext(env.learn_mcp_step_06_auth, claims);
        if (!resolution.ok) {
          return jsonRpcError(`Forbidden: ${resolution.reason}`, 403);
        }

        // The company comes only from the verified token. The role was
        // re-read from D1 by resolveAuthContext, so demotions apply at once.
        const handler = createMcpHandler(() =>
          createServer({
            databaseUrl: resolveConnectionString(env),
            authCtx: resolution.ctx,
            db: env.learn_mcp_step_06_auth,
          }),
        );
        return handler(mcpRequest, env, ctx);
      },
      { resource },
    );

    return protectedMcp(request);
  },
};
