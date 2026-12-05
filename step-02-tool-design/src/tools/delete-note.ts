import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const input = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Note ID is required.")
    .max(100, "Note ID must be 100 characters or fewer.")
    .describe("The ID of the note to delete, such as a note ID returned by list_notes."),
});

const output = z.object({
  id: z.string(),
  deleted: z.boolean(),
});

export function registerDeleteNote(server: McpServer, notesKv: KVNamespace): void {
  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Deletes a saved note from Cloudflare KV by its ID. Use this when the user wants to remove a note.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
        destructiveHint: true,
      },
    },
    async ({ id }) => {
      const normalizedId = id.trim();
      const existing = await notesKv.get(`note:${normalizedId}`, "text");

      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `No note found with ID "${normalizedId}".`,
            },
          ],
        };
      }

      await notesKv.delete(`note:${normalizedId}`);

      return {
        content: [{ type: "text", text: `Deleted note ID "${normalizedId}".` }],
        structuredContent: { id: normalizedId, deleted: true },
      };
    },
  );
}
