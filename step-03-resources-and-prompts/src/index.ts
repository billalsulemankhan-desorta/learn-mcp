import { createMcpHandler } from "agents/mcp";
import { createServer } from "./server";

export interface Env {
  NOTES: KVNamespace;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const server = createServer(env.NOTES);
    return createMcpHandler(server)(request, env, ctx);
  },
};