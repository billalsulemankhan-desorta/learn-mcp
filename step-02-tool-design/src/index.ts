import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

const handler = createMcpHandler(createServer);

export default {
  fetch: handler,
} satisfies ExportedHandler;
