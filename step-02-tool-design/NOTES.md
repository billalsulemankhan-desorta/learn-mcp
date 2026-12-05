https://learn-mcp-step-02.bilal-mcp.workers.dev/mcp

# Step 02: Tool Design - Notes

## Overview
- Project: `learn-mcp` - Step 02 (`step-02-tool-design`)
- Endpoint: `https://learn-mcp-step-02.bilal-mcp.workers.dev/mcp`
- Hosting: Cloudflare Workers with Cloudflare KV (`NOTES`)
- Tools Exposed: `create_note`, `list_notes`, `get_note`, and `delete_note`

## How to Run, Test, and Deploy
- Run locally & inspect: Start the worker locally with Wrangler and test CRUD tools in the MCP Inspector.
- Deploy: Deploy with `npx wrangler deploy` to get the `*.workers.dev/mcp` URL.
- Connect clients: Add `https://learn-mcp-step-02.bilal-mcp.workers.dev/mcp` in Claude and ChatGPT, run the CRUD prompts, and save `claude.png` and `chatgpt.png`.

## Reflection
- Learned: How to design stateful MCP CRUD tools backed by Cloudflare KV with Zod input validation and clear error handling for missing records.
- Hard & how I got past it: Hit an MCP SDK version/import mismatch causing runtime worker errors (`Error 1101`), diagnosed it with `wrangler tail`, and fixed it by standardizing `McpServer` imports to `@modelcontextprotocol/sdk/server/mcp.js`.
- Next: Explore adding structured tool annotations, richer query filters, and automated multi-step tool workflow tests.
