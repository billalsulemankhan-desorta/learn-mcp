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
  learn_mcp_step_17_auth: D1Database;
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
      return new Response(JSON.stringify({ ok: true, step: "17" }), {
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
    for (const prefix of [
      "/.well-known/oauth-authorization-server",
      "/.well-known/openid-configuration",
    ]) {
      if (url.pathname === prefix || url.pathname === `${prefix}/api/auth`) {
        const canonical = new URL(`/api/auth${prefix}`, url.origin);
        return auth.handler(
          new Request(canonical, { method: "GET", headers: request.headers }),
        );
      }
    }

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
        // Second, explicit check of the token's claims (the SDK checked the
        // signature and resource already): right server, not expired.
        const problems = tokenProblems(claims, { resource });
        if (problems.length > 0) {
          return jsonRpcError(`Unauthorized: ${problems.join(" ")}`, 401);
        }

        // One tenant context per request: company from the verified token,
        // role and tier re-read from D1, so removal or demotion applies now.
        const resolution = await resolveTenantContext(env.learn_mcp_step_17_auth, claims);
        if (!resolution.ok) {
          return jsonRpcError(`Forbidden: ${resolution.reason}`, 403);
        }

        const handler = createMcpHandler(() =>
          createServer({
            authCtx: resolution.ctx,
            db: env.learn_mcp_step_17_auth,
            databases,
            settingsCache,
            directory,
            // Named org:<orgId>:user:<userId> from the verified context.
            userState: getUserState(env, resolution.ctx),
            eventQueue: env.EVENT_QUEUE,
            embeddingEnv: env,
            importQueue: env.IMPORT_QUEUE,
            salesReportWorkflow: env.SALES_REPORT,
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

    // Business events: fan out to subscribers, then leave the outbox.
    if (batch.queue === "learn-mcp-step-17-events") {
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
    if (batch.queue === "learn-mcp-step-17-events-dlq") {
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

    if (batch.queue === "learn-mcp-step-17-order-imports-dlq") {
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
export { SalesReportWorkflow } from "./workflows/sales-report";

