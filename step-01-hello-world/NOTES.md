https://learn-mcp-step-01.bilal-mcp.workers.dev/mcp

# Step 01: Hello World — Notes

## Overview
- Project: `learn-mcp` — Step 01 (`step-01-hello-world`)
- Endpoint: `https://learn-mcp-step-01.bilal-mcp.workers.dev/mcp`
- Hosting: Cloudflare Workers (stateless MCP server)
- Tools Exposed: `greet` and `get_time`

## How to Run, Test, and Deploy
- Run locally & inspect: Start the Worker locally with Wrangler and test tools in the MCP Inspector.
- HTTP check: Send POST requests to `/mcp` (returns `200 OK` with server metadata); direct browser GET returns `Method not allowed.`.
- Deploy: Deploy with `wrangler deploy` to get the `*.workers.dev` `/mcp` URL.
- Connect clients: Add `https://learn-mcp-step-01.bilal-mcp.workers.dev/mcp` in Claude and ChatGPT, call `greet`, and save `claude.png` and `chatgpt.png` in `step-01-hello-world/`.

## Reflection
- Learned: How to build, deploy, and connect a stateless remote MCP server on Cloudflare Workers with `greet` and `get_time` tools.
- Hard & how I got past it: Navigating different UI menus for custom connectors/plugins and checking stateless HTTP POST vs. GET behavior step by step.
- Next on my own: Learn to build a real agent and design better tools in the next steps.