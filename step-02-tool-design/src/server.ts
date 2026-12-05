import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCreateNote } from "./tools/create-note";
import { registerDeleteNote } from "./tools/delete-note";
import { registerGetNote } from "./tools/get-note";
import { registerListNotes } from "./tools/list-notes";

export function createServer(notesKv: KVNamespace): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "1.0.0",
  });

  registerListNotes(server, notesKv);
  registerGetNote(server, notesKv);
  registerCreateNote(server, notesKv);
  registerDeleteNote(server, notesKv);

  return server;
}