import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { describeSchema, type DbConfig } from "../db/queries.js";

export function registerDescribeSchema(server: McpServer, db: DbConfig): void {
  server.registerTool(
    "describe_schema",
    {
      title: "Describe the sales database schema",
      description:
        "Read-only. Returns the tables, columns, primary keys, and foreign keys for the sales database " +
        "(staging.flat_sales and the normalized sales.* tables). Use this to understand the data model " +
        "before answering business questions. Never accepts SQL.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const tables = await describeSchema(db);
      const lines: string[] = [];
      for (const t of tables) {
        lines.push(`${t.schema}.${t.name}`);
        lines.push(`  pk: (${t.primary_key.join(", ") || "none"})`);
        for (const c of t.columns) {
          const nullable = c.is_nullable === "YES" ? "null" : "not null";
          lines.push(`  - ${c.column_name}: ${c.data_type} ${nullable}`);
        }
        for (const fk of t.foreign_keys) {
          lines.push(`  fk: ${fk.column} -> ${fk.references}`);
        }
      }
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: { orgId: db.orgId, tables },
      };
    },
  );
}
