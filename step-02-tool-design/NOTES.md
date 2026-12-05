https://learn-mcp-step-02.bilal-mcp.workers.dev/mcp

- **What I learned:** Learned how to design stateful MCP CRUD tools (`create_note`, `list_notes`, `get_note`, `delete_note`) backed by Cloudflare KV storage with clear input schemas and actionable error handling.
- **What was challenging & how I fixed it:** Faced an MCP SDK import mismatch (`createMcpHandler received an unsupported server` and `Error 1101`), which I debugged using `wrangler tail` and fixed by standardizing `McpServer` imports to `@modelcontextprotocol/sdk/server/mcp.js` across the server and tool modules.
- **What I will explore next:** Next, I will explore adding structured tool annotations, richer query filters, and automated integration tests for multi-step tool workflows.
