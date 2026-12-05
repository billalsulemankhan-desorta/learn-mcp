import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const input = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Note ID is required.")
    .max(100, "Note ID must be 100 characters or fewer.")
    .describe("The unique ID of the note to retrieve, such as a note ID returned by list_notes or create_note."),
});

const noteSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  account: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const output = z.object({
  note: noteSchema,
});

export function registerGetNote(server: McpServer, notesKv: KVNamespace): void {
  server.registerTool(
    "get_note",
    {
      title: "Get a note",
      description:
        "Retrieves a single saved note by its ID from Cloudflare KV. Use this when the user asks to read, open, or view a specific note or account note.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id }) => {
      const normalizedId = id.trim();
      const raw = await notesKv.get(`note:${normalizedId}`, "text");

      if (!raw) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `No note found with ID "${normalizedId}". Call list_notes first to find a valid note ID, or create_note to save a new note.`,
            },
          ],
        };
      }

      let parsed: z.infer<typeof noteSchema>;
      try {
        parsed = noteSchema.parse(JSON.parse(raw));
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Stored note "${normalizedId}" has invalid data format and could not be read. Check the KV entry or recreate the note.`,
            },
          ],
        };
      }

      const accountLabel = parsed.account ? ` [${parsed.account}]` : "";
      return {
        content: [
          {
            type: "text",
            text: `Note "${parsed.title}"${accountLabel} (ID: ${parsed.id}): ${parsed.content}`,
          },
        ],
        structuredContent: { note: parsed },
      };
    },
  );
}