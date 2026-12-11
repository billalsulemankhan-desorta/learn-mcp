import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

type WorkerEntry = {
  fetch: (request: Request) => Promise<Response> | Response;
};

type McpToolResponse<T = Record<string, unknown>> = {
  id: number;
  result?: {
    structuredContent?: T;
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  error?: unknown;
};

async function callTool<T = Record<string, unknown>>(
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<McpToolResponse<T>> {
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
            "io.modelcontextprotocol/clientInfo": { name: "step-02-test", version: "1.0.0" },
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

  return JSON.parse(json) as McpToolResponse<T>;
}

describe("notes toolset with Workers KV", () => {
  it("creates, lists, gets, and deletes a note", async () => {
    // 1. Create a note
    // create_note requires a title and returns the new note's fields flat.
    const created = await callTool<{ id: string; title: string; account: string | null }>(
      1,
      "create_note",
      {
        title: "Karachi Foods follow-up",
        account: "Karachi Foods",
        content: "Called Ali, wants a price list on Friday",
      },
    );

    expect(created.error).toBeUndefined();
    expect(created.result?.isError).toBeFalsy();
    const noteId = created.result?.structuredContent?.id;
    expect(noteId).toBeTruthy();

    // 2. List notes and verify the created note appears
    const listed = await callTool<{ notes: { id: string; account: string }[] }>(
      2,
      "list_notes",
      {},
    );
    expect(listed.result?.isError).toBeFalsy();
    expect(listed.result?.structuredContent?.notes?.some((n) => n.id === noteId)).toBe(true);

    // 3. Get the specific note by ID
    const fetched = await callTool<{ note: { id: string; account: string; content: string } }>(
      3,
      "get_note",
      { id: noteId },
    );
    expect(fetched.result?.isError).toBeFalsy();
    expect(fetched.result?.structuredContent?.note?.account).toBe("Karachi Foods");

    // 4. Delete the note
    const deleted = await callTool<{ deleted: boolean; id: string }>(
      4,
      "delete_note",
      { id: noteId },
    );
    expect(deleted.result?.isError).toBeFalsy();
    expect(deleted.result?.structuredContent?.deleted).toBe(true);

    // 5. Confirm getting it again returns a recoverable tool error (isError: true)
    const missing = await callTool(5, "get_note", { id: noteId });
    expect(missing.error).toBeUndefined();
    expect(missing.result?.isError).toBe(true);
    expect(missing.result?.content[0]?.text).toMatch(/no note found|not found/i);
  });

  it("handles concurrent note creation without mixing up responses", async () => {
    const accounts = Array.from({ length: 10 }, (_, i) => `Account-${i + 1}-Karachi`);

    const replies = await Promise.all(
      accounts.map((account, i) =>
        callTool<{ id: string; account: string | null }>(100 + i, "create_note", {
          title: `Sales visit: ${account}`,
          account,
          content: `Sales visit note for ${account}`,
        }),
      ),
    );

    replies.forEach((reply, i) => {
      expect(reply.error).toBeUndefined();
      expect(reply.result?.isError).toBeFalsy();
      expect(reply.result?.structuredContent?.account).toBe(accounts[i]);
    });
  });
});