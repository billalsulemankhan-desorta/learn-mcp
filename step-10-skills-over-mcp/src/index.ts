import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import type { D1Database } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { createCompanyDirectory, type AuthAdapter } from "./company-directory";
import type { TenantDatabases } from "./db/router";
import type { SettingsCache } from "./settings-cache";
import { resolveTenantContext } from "./tenant";
import { acceptInvitationPage, consentPage, signInPage } from "./pages";
import { createServer } from "./server";

export interface Env {
  learn_mcp_step_10_auth: D1Database;
  // Per-company settings cache (org:<orgId>:settings).
  SETTINGS: KVNamespace;
  // Shared tier and enterprise tier each have their own Hyperdrive config.
  HYPERDRIVE?: { connectionString: string };
  HYPERDRIVE_ENTERPRISE?: { connectionString: string };
  // Local scripts and tests only; not used by the deployed Worker.
  DATABASE_URL?: string;
  // bge-m3 embeddings for the pgvector tools.
  AI?: Ai;
  // "test" selects the deterministic embedder in tests; unset means Workers AI.
  EMBEDDER?: string;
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

function tenantDatabases(env: Env): TenantDatabases {
  const databases: TenantDatabases = {};
  const shared = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (shared) databases.HYPERDRIVE = { connectionString: shared };
  if (env.HYPERDRIVE_ENTERPRISE?.connectionString) {
    databases.HYPERDRIVE_ENTERPRISE = { connectionString: env.HYPERDRIVE_ENTERPRISE.connectionString };
  }
  return databases;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Health check (no DB touch) so deploys are easy to verify.
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, step: "10" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    const baseUrl = (env.BETTER_AUTH_URL ?? url.origin).replace(/\/+$/, "");

    // The pages Better Auth and the invitation flow send people to.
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

    if (url.pathname === "/accept-invitation") {
      const context = await auth.$context;
      const directory = createCompanyDirectory(context.adapter as unknown as AuthAdapter);
      return acceptInvitationPage(request, auth, directory);
    }

    if (url.pathname !== "/mcp") {
      // Better Auth owns /api/auth/* and the OAuth discovery documents.
      return auth.handler(request);
    }

    const context = await auth.$context;
    const directory = createCompanyDirectory(context.adapter as unknown as AuthAdapter);
    const settingsCache: SettingsCache = {
      get: (key) => env.SETTINGS.get(key),
      put: (key, value, options) => env.SETTINGS.put(key, value, options),
      delete: (key) => env.SETTINGS.delete(key),
    };
    const databases = tenantDatabases(env);

    const resource = `${baseUrl}/mcp`;
    const protectedMcp = requireMcpAuth(
      auth,
      async (mcpRequest, claims) => {
        // One tenant context per request: company from the verified token,
        // role and tier re-read from D1, so removal or demotion applies now.
        const resolution = await resolveTenantContext(env.learn_mcp_step_10_auth, claims);
        if (!resolution.ok) {
          return jsonRpcError(`Forbidden: ${resolution.reason}`, 403);
        }

        const handler = createMcpHandler(() =>
          createServer({
            authCtx: resolution.ctx,
            db: env.learn_mcp_step_10_auth,
            databases,
            settingsCache,
            directory,
            embeddingEnv: { AI: env.AI, EMBEDDER: env.EMBEDDER },
          }),
        );
        return handler(mcpRequest, env, ctx);
      },
      { resource },
    );

    return protectedMcp(request);
  },
};
