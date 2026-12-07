import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpAuthContext } from "../mcp-auth";

const DEFAULT_ORG_ID = "default-org";
const DEFAULT_USER_ID = "default-user";

const input = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(200, "Title must be 200 characters or fewer.")
    .describe("Title of the note."),
  content: z
    .string()
    .min(1, "Content is required.")
    .describe("Body of the note."),
  account: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Optional customer or account name, such as 'Karachi Foods'."),
});

const output = z.object({
  id: z.string(),
  title: z.string(),
  account: z.string().nullable(),
  createdAt: z.string(),
});

export function buildNoteKey(orgId: string, userId: string, noteId: string): string {
  return `org:${orgId}:user:${userId}:note:${noteId}`;
}

export function registerCreateNote(
  server: McpServer,
  notesKv: KVNamespace,
  authCtx?: McpAuthContext,
): void {
  server.registerTool(
    "create_note",
    {
      title: "Create a note",
      description:
        "Saves a new note to Cloudflare KV. Use this when the user wants to create or save a note.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        idempotentHint: false,
        destructiveHint: false,
      },
    },
    async ({ title, content, account }) => {
      const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
      const userId = authCtx?.userId ?? DEFAULT_USER_ID;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const note = {
        id,
        orgId,
        userId,
        title,
        content,
        account: account ?? null,
        createdAt: now,
        updatedAt: now,
      };
      await notesKv.put(buildNoteKey(orgId, userId, id), JSON.stringify(note));

      return {
        content: [{ type: "text", text: `Saved note "${title}" (ID: ${id}).` }],
        structuredContent: { id, title, account: note.account, createdAt: now },
      };
    },
  );
}