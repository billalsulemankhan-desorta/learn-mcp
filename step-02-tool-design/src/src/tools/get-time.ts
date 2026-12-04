import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const input = z.object({
  timezone: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('An IANA time zone name such as "Asia/Karachi" or "America/New_York". Defaults to "UTC".'),
});

const output = z.object({
  timezone: z.string(),
  iso: z.string().describe("The current UTC time in ISO 8601 format."),
  local: z.string().describe("The current time written in the requested time zone."),
});

export function registerGetTime(server: McpServer): void {
  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description: "Returns the current time, in UTC or in an IANA time zone the user names. Use it for questions about the current date or time.",
      inputSchema: input,
      outputSchema: output,
      annotations: { readOnlyHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ timezone }) => {
      const zone = timezone ?? "UTC";
      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "full", timeStyle: "long" });
      } catch {
        return {
          isError: true,
          content: [
            { type: "text", text: `"${zone}" is not a valid IANA time zone. Try a name like "Asia/Karachi" or "UTC".` },
          ],
        };
      }
      const now = new Date();
      const result = { timezone: zone, iso: now.toISOString(), local: formatter.format(now) };
      return {
        content: [{ type: "text", text: `${result.local} (${zone})` }],
        structuredContent: result,
      };
    },
  );
}
