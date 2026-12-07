import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { McpAuthContext } from "../mcp-auth";
import { buildNoteKey } from "./create-note";

const DEFAULT_ORG_ID = "default-org";
const DEFAULT_USER_ID = "default-user";

const input = z.object({
  account: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Optional customer or account name filter, such as 'Karachi Foods'."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Maximum number of notes to return (1-100). Defaults to 20."),
});

const noteSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  account: z.string().nullable(),
  updatedAt: z.string(),
});

const output = z.object({
  count: z.number().int().nonnegative(),
  notes: z.array(noteSummarySchema),
});

export function registerListNotes(
  server: McpServer,
  notesKv: KVNamespace,
  authCtx?: McpAuthContext,
): void {
  server.registerTool(
    "list_notes",
    {
      title: "List saved notes",
      description:
        "Lists saved notes from Cloudflare KV, optionally filtered by customer/account name. Use this when the user asks to see, list, or search their notes.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ account, limit }) => {
      const maxItems = limit ?? 20;
      const accountFilter = account?.trim().toLowerCase() ?? null;
      const orgId = authCtx?.orgId ?? DEFAULT_ORG_ID;
      const userId = authCtx?.userId ?? DEFAULT_USER_ID;
      const prefix = buildNoteKey(orgId, userId, "");
      const listed = await notesKv.list({ prefix });

      const notes: z.infer<typeof noteSummarySchema>[] = [];
      for (const key of listed.keys) {
        if (notes.length >= maxItems) break;
        const raw = await notesKv.get(key.name, "text");

        if (!raw) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `KV key "${key.name}" has empty or missing value. Inspect or delete this key and try list_notes again.`,
              },
            ],
          };
        }

        let parsedSummary: z.infer<typeof noteSummarySchema>;
        try {
          const parsedJson = JSON.parse(raw) as unknown;
          parsedSummary = noteSummarySchema.parse(parsedJson);
        } catch {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `Stored note at key "${key.name}" is malformed or does not match the expected note schema. Inspect or recreate that note before listing again.`,
              },
            ],
          };
        }

        const noteAccount = parsedSummary.account;
        if (accountFilter && (!noteAccount || !noteAccount.toLowerCase().includes(accountFilter))) {
          continue;
        }

        notes.push(parsedSummary);
      }

      const summaryText =
        notes.length === 0
          ? "No notes found. Use create_note to add a new note."
          : `Found ${notes.length} note(s): ${notes.map((n) => `${n.title} (${n.id})`).join(", ")}.`;

      return {
        content: [{ type: "text", text: summaryText }],
        structuredContent: { count: notes.length, notes },
      };
    },
  );
}