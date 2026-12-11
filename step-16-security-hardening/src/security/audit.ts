import type { McpServer } from "@modelcontextprotocol/server";
import type { DbConfig } from "../db/queries";
import { forTenant } from "../db/tenant";
import type { TenantContext } from "../tenant";

/**
 * The audit log: who called which tool, when, and whether it worked.
 *
 * It records no arguments and no data, only ids and a short reason, so it is
 * safe to keep and to show to a client's security team. A failure to write it
 * is logged but never fails the tool: an outage must not break the business.
 */
export interface AuditEntry {
  tool: string;
  ok: boolean;
  reason?: string;
  durationMs: number;
}

const INSERT_AUDIT_SQL = `
  INSERT INTO sales.audit_log (org_id, audit_id, user_id, tool, ok, reason, duration_ms)
  VALUES ($1, $2, $3, $4, $5, $6, $7)`;

export async function recordAudit(
  db: DbConfig,
  userId: string,
  entry: AuditEntry,
): Promise<void> {
  try {
    await forTenant(
      { connectionString: db.databaseUrl, orgId: db.orgId },
      async (client) => {
        await client.query(INSERT_AUDIT_SQL, [
          db.orgId,
          crypto.randomUUID(),
          userId,
          entry.tool,
          entry.ok,
          entry.reason ?? null,
          entry.durationMs,
        ]);
      },
    );
  } catch (err) {
    // Never let auditing break the action it audits.
    console.error("[audit] could not write an audit entry:", err instanceof Error ? err.message : err);
  }
}

type AnyHandler = (input: unknown, ctx: unknown) => unknown;

/**
 * Wraps every tool registration so each call is audited once.
 *
 * Patching the one registration method keeps the rule in a single place: a
 * new tool is audited automatically and cannot forget to be.
 */
export function installAudit(
  server: McpServer,
  deps: { db: DbConfig; tenant: TenantContext },
): void {
  const original = server.registerTool.bind(server);

  server.registerTool = function (
    this: McpServer,
    name: string,
    config: Parameters<typeof original>[1],
    handler: Parameters<typeof original>[2],
  ) {
    const wrapped: AnyHandler = async (input, ctx) => {
      const startedAt = Date.now();
      try {
        const result = await (handler as unknown as AnyHandler)(input, ctx);
        const failed = Boolean(
          result && typeof result === "object" && "isError" in result && result.isError,
        );
        await recordAudit(deps.db, deps.tenant.userId, {
          tool: name,
          ok: !failed,
          reason: failed ? "tool_error" : undefined,
          durationMs: Date.now() - startedAt,
        });
        return result;
      } catch (err) {
        await recordAudit(deps.db, deps.tenant.userId, {
          tool: name,
          ok: false,
          reason: "exception",
          durationMs: Date.now() - startedAt,
        });
        throw err;
      }
    };
    return original(name, config, wrapped as never);
  } as typeof server.registerTool;
}
