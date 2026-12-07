import type { McpServer } from "@modelcontextprotocol/server";
import { ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpAuthContext } from "../mcp-auth";
import { buildNoteKey } from "../tools/create-note";

const DEFAULT_ORG_ID = "default-org";
const DEFAULT_USER_ID = "default-user";

export const storedNoteSchema = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  account: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type StoredNote = z.infer<typeof storedNoteSchema>;

export async function listStoredNotes(
  notesKv: KVNamespace,
  authCtx?: McpAuthContext,
): Promise<StoredNote[]> {
  const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
  const userId = authCtx?.userId ?? DEFAULT_USER_ID;
  const prefix = `org:${orgId}:user:${userId}:note:`;
  const listed = await notesKv.list({ prefix });
  const notes: StoredNote[] = [];

  for (const key of listed.keys) {
    const raw = await notesKv.get(key.name, "text");
    if (!raw) continue;

    try {
      const parsed = storedNoteSchema.parse(JSON.parse(raw));
      notes.push(parsed);
    } catch {
      // Skip malformed entries instead of breaking the whole resource listing
    }
  }

  return notes;
}

export async function readStoredNote(
  notesKv: KVNamespace,
  id: string,
  authCtx?: McpAuthContext,
): Promise<StoredNote | null> {
  const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
  const userId = authCtx?.userId ?? DEFAULT_USER_ID;
  const raw = await notesKv.get(
    buildNoteKey(orgId, userId, id.trim()),
    "text",
  );
  if (!raw) return null;

  try {
    return storedNoteSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function registerNoteResources(
  server: McpServer,
  notesKv: KVNamespace,
  authCtx?: McpAuthContext,
): void {
  const template = new ResourceTemplate("note://{id}", {
    list: async () => {
      const notes = await listStoredNotes(notesKv, authCtx);
      return {
        resources: notes.map((note) => ({
          uri: `note://${note.id}`,
          name: note.account ? `${note.title} [${note.account}]` : note.title,
          description: note.account ? `Note for account: ${note.account}` : "Saved note",
          mimeType: "text/plain",
        })),
      };
    },
  });

  server.registerResource(
    "note",
    template,
    {
      title: "Note Resource",
      description: "Read-only note content exposed at note://{id} so users or hosts can attach notes.",
      mimeType: "text/plain",
    },
    async (uri, variables) => {
      const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
      const userId = authCtx?.userId ?? DEFAULT_USER_ID;
      const rawId = variables.id;
      const noteId = Array.isArray(rawId) ? rawId[0] : rawId;

      if (!noteId || !noteId.trim()) {
        throw new Error("Invalid note URI: missing note ID.");
      }

      const note = await readStoredNote(notesKv, noteId, authCtx);
      if (!note) {
        throw new Error(`Note not found for resource URI: ${uri.href}`);
      }

      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: note.content,
          },
        ],
      };
    },
  );
}
