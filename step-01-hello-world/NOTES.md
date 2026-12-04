# Step 01: Hello World — Notes

## Overview
- **Project:** `learn-mcp` — Step 01 (`step-01-hello-world`)
- **Endpoint:** `https://learn-mcp-step-01.bilal-mcp.workers.dev/mcp`
- **Hosting:** Cloudflare Workers (stateless MCP server)
- **Tools Exposed:** `greet` (greets a given name) and `get_time` (returns current time in UTC or an IANA timezone)

## Verification & Testing
- **HTTP / `curl.exe`:** Verified POST requests to `/mcp` return `HTTP/1.1 200 OK` with server metadata (`learn-mcp-step-01`). Opening the endpoint directly in a browser with a `GET` request returns `Method not allowed.`.
- **Claude:** Added as a custom connector (`learn-mcp-step-01` / `MCP`) with no sign-in required, confirmed `get_time` and `greet` tool schemas, invoked `greet` for Bilal, and saved the screenshot (`claude.png`).
- **ChatGPT:** Added as a custom MCP server/plugin pointing to `https://learn-mcp-step-01.bilal-mcp.workers.dev/mcp`, tested tool execution, and saved the screenshot (`chatgpt.png`).

## Challenges & Takeaways
- **Navigating UI menus:** Custom connector/plugin menus differed slightly across interfaces and required checking **Plugins** (`Add`) in Claude and the custom MCP modal in ChatGPT.
- **Stateless HTTP behavior:** Confirmed how stateless MCP endpoints respond to standard HTTP POST tool calls versus plain browser GET requests.
- **File & Git workflow:** Kept screenshots inside `step-01-hello-world` alongside the project files before committing, tagging `step-01-done`, and pushing via GitHub Desktop.