import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const input = z.object({
  name: z.string().trim().min(1).max(50).describe("The name of the person to greet, 1 to 50 characters."),
});

const output = z.object({
  greeting: z.string(),
});

export function registerGreet(server: McpServer): void {
  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description: "Returns a friendly greeting for the given name. Use it when the user asks to greet or say hello to someone.",
      inputSchema: input,
      outputSchema: output,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const result = { greeting: `Hello, ${name}! Welcome to Stockroom.` };
      return {
        content: [{ type: "text", text: result.greeting }],
        structuredContent: result,
      };
    },
  );
}
