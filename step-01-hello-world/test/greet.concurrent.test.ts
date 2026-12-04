import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

type WorkerEntry = {
  fetch: (request: Request) => Promise<Response> | Response;
};

async function callTool(id: number, name: string, args: Record<string, unknown>) {
  const worker = (exports as unknown as { default: WorkerEntry }).default;
  const response = await worker.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL_VERSION,
        "mcp-method": "tools/call",
        "mcp-name": name,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": { name: "step-01-test", version: "1.0.0" },
          },
        },
      }),
    }),
  );
  expect(response.status).toBe(200);
  const text = await response.text();
  const json = text.trimStart().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((line: string) => line.startsWith("data:"))
        .map((line: string) => line.slice(5).trim())
        .join("");
  return JSON.parse(json) as {
    id: number;
    result?: { structuredContent?: { greeting: string }; content: { type: string; text: string }[]; isError?: boolean };
    error?: unknown;
  };
}

describe("greet under concurrency", () => {
  it("answers 20 simultaneous calls, each with its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `Person${i + 1}-${["Ayesha", "Bilal", "Sana", "Omar", "Zara"][i % 5]}`);

    const replies = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));

    replies.forEach((reply, i) => {
      expect(reply.error).toBeUndefined();
      expect(reply.id).toBe(i + 1);
      expect(reply.result?.isError).toBeFalsy();
      const expected = `Hello, ${names[i]}! Welcome to Stockroom.`;
      expect(reply.result?.structuredContent?.greeting).toBe(expected);
      expect(reply.result?.content[0]?.text).toBe(expected);
      for (const other of names.filter((n) => n !== names[i])) {
        expect(reply.result?.content[0]?.text).not.toContain(other);
      }
    });
  });
});
