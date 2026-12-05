import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerSummarizeNotesPrompt(server: McpServer): void {
  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize Notes",
      description:
        "Creates a prompt to summarize saved notes, optionally filtered or focused on a specific tag or account.",
      argsSchema: {
        tag: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe("Optional tag or account label to focus the summary on."),
      },
    },
    ({ tag }) => {
      const cleanTag = tag?.trim();
      const scopeInstruction = cleanTag
        ? `Focus specifically on notes matching or tagged with "${cleanTag}" (including matching account/tag labels if present).`
        : "Include all relevant recent notes across accounts/tags.";

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                "Please summarize the saved notes.",
                scopeInstruction,
                "First inspect available notes via the notes tools (such as list_notes / get_note) and/or any attached note://{id} resources.",
                "Then provide a clear, concise summary with key takeaways, action items or follow-ups, and note IDs/titles referenced.",
              ].join(" "),
            },
          },
        ],
      };
    },
  );
}