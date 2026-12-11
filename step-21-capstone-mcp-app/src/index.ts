import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import type { D1Database } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import { createCompanyDirectory, type AuthAdapter } from "./company-directory";
import type { SettingsCache } from "./settings-cache";
import { resolveTenantContext } from "./tenant";
import { acceptInvitationPage, consentPage, signInPage } from "./pages";
import { createServer } from "./server";
import { processDeadLetterMessage, processImportMessage, type ImportConsumerEnv } from "./imports/consumer";
import type { ImportMessage } from "./imports/imports";
import { getUserState } from "./durable/user-state-client";
import { tokenProblems } from "./security/tokens";
import { withSpan } from "./observability";

export interface Env {
  learn_mcp_step_21_auth: D1Database;
  // Per-company settings cache (org:<orgId>:settings).
  SETTINGS: KVNamespace;
  // The shared Neon database, reached through Hyperdrive (query caching off).
  HYPERDRIVE?: { connectionString: string };
  // Local scripts and tests only; not used by the deployed Worker.
  DATABASE_URL?: string;
  // Supplier price-list and stock-count imports: producer and consumer here.
  IMPORT_QUEUE: Queue<ImportMessage>;
  // Per-user Durable Object: the purchase-order draft and the rate limit.
  USER_STATE: DurableObjectNamespace;
  // Wrangler secrets; local values live in .dev.vars (never committed).
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  // HMAC key for sealed elicitation confirmations (32+ characters).
  REQUEST_STATE_SECRET?: string;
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

// Discovery documents are fetched cross-origin by MCP clients and their
// browser-based consent screens, so every well-known response carries CORS
// headers and preflight OPTIONS requests succeed. A blocked fetch here makes
// the client report that it could not detect the sign-in method.
const WELL_KNOWN_PATHS = [
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(corsHeaders)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Adds this MCP server as the requested audience when an OAuth client leaves
 * out the RFC 8707 `resource` parameter. Without an audience the provider
 * issues an opaque access token, and the /mcp guard can only verify JWTs, so
 * the client would finish sign-in and then see zero tools. This auth server
 * serves exactly one resource, so defaulting the audience is safe.
 */
async function withDefaultResource(request: Request, resource: string): Promise<Request> {
  const url = new URL(request.url);

  if (request.method === "GET" || request.method === "HEAD") {
    if (url.searchParams.has("resource")) return request;
    url.searchParams.set("resource", resource);
    return new Request(url.toString(), { method: request.method, headers: request.headers });
  }

  if (request.method !== "POST") return request;

  const body = await request.text();
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/x-www-form-urlencoded")) {
    return new Request(request.url, { method: request.method, headers: request.headers, body });
  }

  const params = new URLSearchParams(body);
  // Only the code exchange is defaulted: a refresh request must keep the
  // audience the original grant was bound to, not add a new one.
  if (params.has("resource") || params.get("grant_type") !== "authorization_code") {
    return new Request(request.url, { method: request.method, headers: request.headers, body });
  }
  params.set("resource", resource);
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: params.toString(),
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Health check (no DB touch) so deploys are easy to verify.
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, step: "21" }), {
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

    // Compatibility for MCP clients that probe well-known metadata at the
    // origin instead of under the issuer's path. Better Auth serves it under
    // /api/auth, and a 404 here can end the OAuth flow before it starts.
    // Both forms are covered:
    //   /.well-known/<name>            (bare)
    //   /.well-known/<name>/api/auth   (RFC 8414 path insertion)
    const wellKnownPath = WELL_KNOWN_PATHS.find(
      (path) => url.pathname === path || url.pathname === `${path}/api/auth`,
    );
    if (wellKnownPath) {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }
      if (
        wellKnownPath.startsWith("/.well-known/oauth-authorization-server") ||
        wellKnownPath.startsWith("/.well-known/openid-configuration")
      ) {
        const canonical = new URL(`/api/auth${wellKnownPath}`, url.origin);
        return withCors(
          await auth.handler(
            new Request(canonical, { method: "GET", headers: request.headers }),
          ),
        );
      }
      // The protected-resource document is already served at the origin.
      return withCors(await auth.handler(request));
    }

    if (url.pathname === "/consent") {
      return consentPage(request, auth);
    }

    if (url.pathname === "/accept-invitation") {
      const context = await auth.$context;
      const directory = createCompanyDirectory(context.adapter as unknown as AuthAdapter);
      return acceptInvitationPage(request, auth, directory);
    }

    // A client that omits the RFC 8707 resource parameter would otherwise get
    // an opaque token that /mcp cannot verify (see withDefaultResource).
    if (
      url.pathname === "/api/auth/oauth2/authorize" ||
      url.pathname === "/api/auth/oauth2/token"
    ) {
      return auth.handler(await withDefaultResource(request, `${baseUrl}/mcp`));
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
    const databaseUrl = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;

    const resource = `${baseUrl}/mcp`;
    const protectedMcp = requireMcpAuth(
      auth,
      async (mcpRequest, claims) => {
        // Second, explicit check of the token's claims (the SDK checked the
        // signature and resource already): right server, not expired.
        const problems = tokenProblems(claims, { resource });
        if (problems.length > 0) {
          return jsonRpcError(`Unauthorized: ${problems.join(" ")}`, 401);
        }

        // One tenant context per request: company from the verified token,
        // role re-read from D1, so removal or demotion applies now.
        const resolution = await resolveTenantContext(env.learn_mcp_step_21_auth, claims);
        if (!resolution.ok) {
          return jsonRpcError(`Forbidden: ${resolution.reason}`, 403);
        }
        if (!databaseUrl) {
          return jsonRpcError("No business database is configured for this Worker.", 500);
        }

        const handler = createMcpHandler(() =>
          createServer({
            authCtx: resolution.ctx,
            db: env.learn_mcp_step_21_auth,
            databaseUrl,
            settingsCache,
            directory,
            // Named org:<orgId>:user:<userId> from the verified context.
            userState: getUserState(env, resolution.ctx),
            importQueue: env.IMPORT_QUEUE,
            requestStateSecret: env.REQUEST_STATE_SECRET,
          }),
        );
        return handler(mcpRequest, env, ctx);
      },
      { resource },
    );

    return protectedMcp(request);
  },

  // Background consumer: the same Worker that serves /mcp processes import
  // batches. Delivery is at least once, so every write is idempotent.
  async queue(batch: MessageBatch<ImportMessage>, env: Env): Promise<void> {
    // One structured line per batch (queue name and count only, no payloads).
    console.log(
      JSON.stringify({ event: "queue_batch", queue: batch.queue, messages: batch.messages.length }),
    );

    const traced = <T>(queue: string, message: Message<ImportMessage>, fn: () => Promise<T>): Promise<T> =>
      withSpan(
        "queue.process",
        {
          "messaging.system": "cloudflare-queues",
          "messaging.destination.name": queue,
          "tenant.org_id": message.body.orgId,
        },
        fn,
      );

    // Queue names carry the environment suffix (…-inventory-imports in dev,
    // …-staging-inventory-imports in staging), so match the stable ending. An
    // exact-name check would send a staging message to the wrong processor.
    if (batch.queue.endsWith("-inventory-imports-dlq")) {
      for (const message of batch.messages) {
        try {
          await traced(batch.queue, message, () =>
            processDeadLetterMessage(env as ImportConsumerEnv, message.body),
          );
          message.ack();
        } catch (err) {
          console.error("[queue] dead-letter message failed:", err);
          message.retry();
        }
      }
      return;
    }

    for (const message of batch.messages) {
      try {
        await traced(batch.queue, message, () =>
          processImportMessage(env as ImportConsumerEnv, message.body),
        );
        message.ack();
      } catch (err) {
        // Transient (database down, unexpected): retry, then the DLQ takes it.
        console.error("[queue] import message failed, retrying:", err);
        message.retry();
      }
    }
  },
};

export { UserState } from "./durable/user-state";
