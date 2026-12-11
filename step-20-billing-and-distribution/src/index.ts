import { createMcpHandler } from "agents/mcp/server";
import { requireMcpAuth } from "@better-auth/mcp";
import type { D1Database } from "@cloudflare/workers-types";
import { createAuth } from "./auth";
import type { BillingContext } from "./billing/context";
import { createNeonPlanStore } from "./billing/store";
import { createStripeClient, verifyStripeSignature } from "./billing/stripe";
import { getCompanyUsage } from "./billing/usage-client";
import { handleStripeWebhook } from "./billing/webhook";
import { createCompanyDirectory, type AuthAdapter } from "./company-directory";
import type { TenantDatabases } from "./db/router";
import type { SettingsCache } from "./settings-cache";
import { resolveTenantContext, type TenantContext } from "./tenant";
import { acceptInvitationPage, billingCancelledPage, billingCompletePage, consentPage, signInPage } from "./pages";
import { createServer } from "./server";
import { processDeadLetterMessage, processImportMessage, type ImportConsumerEnv } from "./imports/consumer";
import type { ImportMessage } from "./imports/imports";
import { getUserState } from "./durable/user-state-client";
import { tokenProblems } from "./security/tokens";
import { withSpan } from "./observability";
import type { SalesReportParams } from "./workflows/sales-report";
import {
  processDeadLetterEventMessage,
  processEventMessage,
  type EventConsumerEnv,
  type EventMessage,
} from "./events/consumer";

export interface Env {
  learn_mcp_step_20_auth: D1Database;
  // Per-company settings cache (org:<orgId>:settings).
  SETTINGS: KVNamespace;
  // Shared tier and enterprise tier each have their own Hyperdrive config.
  HYPERDRIVE?: { connectionString: string };
  HYPERDRIVE_ENTERPRISE?: { connectionString: string };
  // Local scripts and tests only; not used by the deployed Worker.
  DATABASE_URL?: string;
  // Business events: producer in create_order, consumer in this same Worker.
  EVENT_QUEUE: Queue<EventMessage>;
  // Bulk order imports: producer in bulk_import_orders, consumer below.
  IMPORT_QUEUE: Queue<ImportMessage>;
  // Year-end sales report jobs (started by a tool, resumed on approval).
  SALES_REPORT: Workflow<SalesReportParams>;
  // bge-m3 embeddings for the semantic search tools.
  AI: Ai;
  // Per-user Durable Object: drafts, rate limits, event subscriptions.
  USER_STATE: DurableObjectNamespace;
  // Per-company Durable Object: the monthly usage counter (org:<orgId>).
  COMPANY_USAGE: DurableObjectNamespace;
  // Wrangler secrets; local values live in .dev.vars (never committed).
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  // HMAC key for sealed elicitation confirmations (32+ characters).
  REQUEST_STATE_SECRET?: string;
  // Stripe, test mode only. Keys are secrets; prices can be vars or secrets.
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PRO?: string;
  STRIPE_PRICE_TEAM?: string;
  // "off" hides every upgrade link, for a ChatGPT directory listing
  // (OpenAI's plugin guidelines do not allow selling inside the plugin).
  UPGRADE_LINKS?: string;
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

/**
 * Billing for one request. Plans live in the shared database even for an
 * enterprise company: a subscription belongs to the company as a customer,
 * and the webhook (which has no tenant) must find it in one place.
 */
function billingFor(
  env: Env,
  ctx: TenantContext,
  databases: TenantDatabases,
  baseUrl: string,
): BillingContext {
  const shared = databases.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  if (!shared) throw new Error("Billing needs the shared database (HYPERDRIVE or DATABASE_URL).");
  const prices = { pro: env.STRIPE_PRICE_PRO, team: env.STRIPE_PRICE_TEAM };
  return {
    tenant: ctx,
    db: { databaseUrl: shared, orgId: ctx.orgId },
    store: createNeonPlanStore(shared),
    usage: getCompanyUsage(env, ctx.orgId),
    stripe: env.STRIPE_SECRET_KEY
      ? createStripeClient({ secretKey: env.STRIPE_SECRET_KEY, prices })
      : undefined,
    prices,
    baseUrl,
    upgradeLinks: env.UPGRADE_LINKS !== "off",
  };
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
      return new Response(JSON.stringify({ ok: true, step: "20" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // Stripe posts here with no signed-in user: the signature over the raw
    // body is the only credential, and the handler finds the company from the
    // Checkout session this server stored (never from metadata).
    if (url.pathname === "/billing/webhook") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405 });
      }
      const shared = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
      if (!shared) return new Response("No billing database configured.", { status: 500 });
      const rawBody = await request.text();
      const outcome = await handleStripeWebhook(
        {
          store: createNeonPlanStore(shared),
          verify: (payload, header) =>
            verifyStripeSignature(payload, header, env.STRIPE_WEBHOOK_SECRET ?? ""),
        },
        rawBody,
        request.headers.get("stripe-signature"),
      );
      return Response.json(outcome.body, { status: outcome.status });
    }

    const baseUrl = (env.BETTER_AUTH_URL ?? url.origin).replace(/\/+$/, "");

    // The pages Better Auth and the invitation flow send people to.
    if (url.pathname === "/sign-in") {
      return signInPage(request);
    }

    // Where Stripe Checkout sends the browser back. They show no company data.
    if (url.pathname === "/billing/complete") {
      return billingCompletePage(request);
    }
    if (url.pathname === "/billing/cancelled") {
      return billingCancelledPage();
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
    const databases = tenantDatabases(env);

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
        // role and tier re-read from D1, so removal or demotion applies now.
        const resolution = await resolveTenantContext(env.learn_mcp_step_20_auth, claims);
        if (!resolution.ok) {
          return jsonRpcError(`Forbidden: ${resolution.reason}`, 403);
        }

        const handler = createMcpHandler(() =>
          createServer({
            authCtx: resolution.ctx,
            db: env.learn_mcp_step_20_auth,
            databases,
            settingsCache,
            directory,
            // Named org:<orgId>:user:<userId> from the verified context.
            userState: getUserState(env, resolution.ctx),
            eventQueue: env.EVENT_QUEUE,
            embeddingEnv: env,
            importQueue: env.IMPORT_QUEUE,
            salesReportWorkflow: env.SALES_REPORT,
            billing: billingFor(env, resolution.ctx, databases, baseUrl),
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
  async queue(
    batch: MessageBatch<ImportMessage | EventMessage>,
    env: Env,
  ): Promise<void> {
    // One structured line per batch (queue name and count only, no payloads).
    console.log(
      JSON.stringify({ event: "queue_batch", queue: batch.queue, messages: batch.messages.length }),
    );

    const traced = <T>(
      queue: string,
      message: Message<ImportMessage | EventMessage>,
      fn: () => Promise<T>,
    ): Promise<T> =>
      withSpan(
        "queue.process",
        {
          "messaging.system": "cloudflare-queues",
          "messaging.destination.name": queue,
          "tenant.org_id": message.body.orgId,
        },
        fn,
      );

    // Queue names carry the environment suffix (…-events in dev,
    // …-staging-events in staging), so match the stable ending. An exact-name
    // check would send a staging event message to the import processor.
    const queueKind = (suffix: string): boolean => batch.queue.endsWith(suffix);

    // Business events: fan out to subscribers, then leave the outbox.
    if (queueKind("-events")) {
      for (const message of batch.messages) {
        try {
          await traced(batch.queue, message, () =>
            processEventMessage(env as unknown as EventConsumerEnv, message.body as EventMessage),
          );
          message.ack();
        } catch (err) {
          console.error("[queue] event message failed, retrying:", err);
          message.retry();
        }
      }
      return;
    }

    // Events that ran out of retries: stop retrying, but say so.
    if (queueKind("-events-dlq")) {
      for (const message of batch.messages) {
        try {
          await traced(batch.queue, message, () =>
            processDeadLetterEventMessage(
              env as unknown as EventConsumerEnv,
              message.body as EventMessage,
            ),
          );
          message.ack();
        } catch (err) {
          console.error("[queue] event dead-letter message failed:", err);
          message.retry();
        }
      }
      return;
    }

    if (queueKind("-order-imports-dlq")) {
      for (const message of batch.messages) {
        try {
          await traced(batch.queue, message, () =>
            processDeadLetterMessage(env as ImportConsumerEnv, message.body as ImportMessage),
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
          processImportMessage(env as ImportConsumerEnv, message.body as ImportMessage),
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
export { CompanyUsage } from "./durable/company-usage";
export { SalesReportWorkflow } from "./workflows/sales-report";

