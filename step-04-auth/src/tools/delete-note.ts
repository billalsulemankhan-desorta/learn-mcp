import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpAuthContext } from "../mcp-auth";
import { buildNoteKey } from "./create-note";

const DEFAULT_ORG_ID = "default-org";
const DEFAULT_USER_ID = "default-user";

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

type NotesKv = { get(key: string, options: "text"): Promise<string | null>; delete(key: string): Promise<void>; };

export function registerDeleteNote(
  server: McpServer,
  notesKv: NotesKv,
  authCtx?: McpAuthContext
): void {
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
      const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
      const userId = authCtx?.userId ?? DEFAULT_USER_ID;
      const normalizedId = id.trim();
      const key = buildNoteKey(orgId, userId, normalizedId);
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