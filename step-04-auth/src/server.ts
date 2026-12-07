import type { D1Database } from "@cloudflare/workers-types";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { registerSummarizeNotesPrompt } from "./prompts/summarize-notes";
import { registerNoteResources } from "./resources/note-resource";
import type { McpAuthContext } from "./mcp-auth";
import { registerCreateNote } from "./tools/create-note";
import { registerDeleteNote } from "./tools/delete-note";
import { registerGetNote } from "./tools/get-note";
import { registerListNotes } from "./tools/list-notes";

export function createServer(
  notesKv: KVNamespace,
  authCtx?: McpAuthContext,
): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "1.0.0",
  });

  registerListNotes(server, notesKv, authCtx);
  registerGetNote(server, notesKv, authCtx);
  registerCreateNote(server, notesKv, authCtx);
  registerDeleteNote(server, notesKv, authCtx);

  registerNoteResources(server, notesKv, authCtx);
  registerSummarizeNotesPrompt(server);

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description: "List members of the company (admin or owner only)",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
      },
    },
    async () => {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                organizationId: "default-org",
                members: [],
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  return server;
}
