import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const input = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Note ID is required.")
    .max(100, "Note ID must be 100 characters or fewer.")
    .describe("The unique ID of the note to delete. Obtain it from list_notes first if unknown."),
});

const output = z.object({
  deleted: z.boolean(),
  id: z.string(),
});

export function registerDeleteNote(server: McpServer, notesKv: KVNamespace): void {
  server.registerTool(
    "delete_note",
    {
      title: "Delete a note",
      description:
        "Permanently deletes a note by its ID from Cloudflare KV. Use this only when the user explicitly asks to delete or remove a note.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const normalizedId = id.trim();
      const key = `note:${normalizedId}`;
      const existing = await notesKv.get(key, "text");

      if (!existing) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Cannot delete: no note found with ID "${normalizedId}". Call list_notes to verify existing note IDs.`,
            },
          ],
        };
      }

      await notesKv.delete(key);
      await server.sendResourceListChanged();

      return {
        content: [
          {
            type: "text",
            text: `Deleted note with ID "${normalizedId}".`,
          },
        ],
        structuredContent: { deleted: true, id: normalizedId },
      };
    },
  );
}