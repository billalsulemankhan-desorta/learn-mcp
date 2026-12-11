import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

export interface Env {
  NOTES: KVNamespace;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // The stateless handler takes a factory, so every request gets a fresh
    // McpServer and no state is kept in the Worker's memory between requests.
    const handler = createMcpHandler(() => createServer(env.NOTES));
    return handler(request, env, ctx);
  },
};