import { createMcpHandler } from "agents/mcp/server";
import type { D1Database } from "@cloudflare/workers-types";
import { createServer } from "./server";

export interface Env {
  NOTES: KVNamespace;
  learn_mcp_step_04_auth: D1Database;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const server = createMcpHandler(() => createServer(env.NOTES));
    return server(request, env, ctx);
  },
};
