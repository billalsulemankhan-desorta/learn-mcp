import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { embedTexts, embedderName, type EmbeddingEnv } from "../embeddings";
import { policyThreshold } from "../policies";
import { searchPolicyPassages, type DbConfig } from "../db/queries";

const input = z.object({
  question: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .describe("The user's question in their own words, such as 'can I discount a new customer 15%?'"),
});

const output = z.object({
  abstained: z.boolean(),
  threshold: z.number(),
  passages: z.array(
    z.object({
      document_id: z.string(),
      title: z.string(),
      line: z.number(),
      content: z.string(),
      similarity: z.number(),
    }),
  ),
  message: z.string(),
});

export function registerSearchSalesPolicy(
  server: McpServer,
  db: DbConfig,
  embeddingEnv: EmbeddingEnv,
): void {
  server.registerTool(
    "search_sales_policy",
    {
      title: "Search sales policy",
      description:
        "Read-only. Searches the signed-in company's sales policy documents (discounts, returns, credit terms) " +
        "by meaning, not just words. Returns up to three passages, each with its document, line and similarity: " +
        "cite them in your answer. If abstained is true, say the policies do not cover the question and suggest " +
        "asking a manager; do not guess.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ question }) => {
      const embedder = embedderName(embeddingEnv);
      const threshold = policyThreshold(embedder);
      const [embedding] = await embedTexts(embeddingEnv, [question]);
      const nearest = await searchPolicyPassages(db, embedding, 3);
      const passages = nearest.filter((passage) => passage.similarity >= threshold);

      if (passages.length === 0) {
        const message =
          `Not covered: no policy passage is close enough to this question (best similarity ` +
          `${nearest[0] ? nearest[0].similarity.toFixed(2) : "none"}, threshold ${threshold}). ` +
          "Tell the user the policies do not cover it and that they should ask a manager.";
        return {
          content: [{ type: "text", text: message }],
          structuredContent: { abstained: true, threshold, passages: [], message },
        };
      }

      const lines = passages.map(
        (passage) =>
          `- ${passage.title} (${passage.document_id}), line ${passage.line} [similarity ${passage.similarity.toFixed(2)}]: ${passage.content}`,
      );
      return {
        content: [
          {
            type: "text",
            text:
              `Found ${passages.length} policy passage(s) for your company. Cite the document and line in your answer:\n` +
              lines.join("\n"),
          },
        ],
        structuredContent: {
          abstained: false,
          threshold,
          passages,
          message: "Answer from these passages only, with citations.",
        },
      };
    },
  );
}
