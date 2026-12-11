import {
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
} from "@opentelemetry/api";
import type { TenantContext } from "./tenant";

/**
 * Logging and tracing for the server.
 *
 * Two rules keep this safe to ship:
 *   1. Logs are structured JSON with ids, counts and durations only. Never
 *      tool arguments, row contents, emails or secrets.
 *   2. A span is a timing/flow record, not a data store: attributes follow the
 *      same rule as logs.
 *
 * On Cloudflare the OpenTelemetry API is connected to Workers traces (turned
 * on in wrangler.jsonc) and console.log lines become Workers Logs. In tests
 * and scripts the API is a no-op, so the same code runs everywhere.
 */
const tracer = trace.getTracer("stockroom-mcp", "1.0.0");

/** The subset of a tenant a log line may carry: ids, never names or emails. */
export function tenantAttributes(
  tenant: Pick<TenantContext, "orgId" | "userId" | "requestId">,
): Attributes {
  return {
    "tenant.org_id": tenant.orgId,
    "tenant.user_id": tenant.userId,
    "request.id": tenant.requestId,
  };
}

/** A stable, low-cardinality error label for logs (never the message itself). */
export function errorType(err: unknown): string {
  if (err instanceof Error && err.name) return err.name;
  return typeof err === "string" ? "Error" : "UnknownError";
}

export interface ToolCallLog {
  tool: string;
  orgId: string;
  userId: string;
  requestId: string;
  ok: boolean;
  /** "tool_error" for a returned isError result, otherwise the error's name. */
  errorType?: string;
  durationMs: number;
}

/**
 * One JSON line per tool call. Workers Logs indexes each field, so you can
 * count failures by tool or find one request by its id.
 */
export function logToolCall(entry: ToolCallLog): void {
  console.log(JSON.stringify({ event: "tool_call", ...entry }));
}

/**
 * Runs `fn` inside one span and always ends it, even when `fn` throws.
 * Returns what `fn` returns, and rethrows what it throws: tracing must never
 * change the tool's behaviour.
 */
export async function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.recordException(err instanceof Error ? err : String(err));
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      throw err;
    } finally {
      span.end();
    }
  });
}
