import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const input = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(120, "Title must be 120 characters or fewer.")
    .describe("Short title for the note, such as 'Karachi Foods follow-up'."),
  content: z
    .string()
    .trim()
    .min(1, "Content is required.")
    .max(4000, "Content must be 4000 characters or fewer.")
    .describe("Main body of the note, such as call details or next steps."),
  account: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Optional customer or account name, such as 'Karachi Foods'."),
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

export function registerCreateNote(server: McpServer, notesKv: KVNamespace): void {
  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Creates and saves a new note in Cloudflare KV. Use this when the user asks to save, jot down, record, or create a note or account note.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, content, account }) => {
      const cleanTitle = title.trim();
      const cleanContent = content.trim();
      const cleanAccount = account?.trim() ? account.trim() : null;

      if (!cleanTitle || !cleanContent) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Both title and content are required and cannot be empty. Provide a non-empty title and content.",
            },
          ],
        };
      }

      const id = crypto.randomUUID().slice(0, 8);
      const now = new Date().toISOString();
      const note = {
        id,
        title: cleanTitle,
        content: cleanContent,
        account: cleanAccount,
        createdAt: now,
        updatedAt: now,
      };

      await notesKv.put(`note:${id}`, JSON.stringify(note));
      await server.sendResourceListChanged();

      return {
        content: [
          {
            type: "text",
            text: `Saved note "${note.title}" (ID: ${note.id}).`,
          },
        ],
        structuredContent: { note },
      };
    },
  );
}