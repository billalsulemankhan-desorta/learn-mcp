import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { embedTexts, embedderName, type EmbeddingEnv } from "../embeddings";
import { productThreshold } from "../policies";
import { findProductMatches, type DbConfig } from "../db/queries";

const input = z.object({
  query: z
    .string()
    .trim()
    .min(2)
    .max(300)
    .describe("What the user is looking for, in their words, such as 'something for keeping vaccines cold'."),
  limit: z.number().int().min(1).max(10).optional().describe("How many products to return (1-10, default 5)."),
});

const productSchema = z.object({
  product_id: z.number(),
  product_name: z.string(),
  description: z.string(),
  similarity: z.number(),
});

const output = z.object({
  products: z.array(productSchema),
  message: z.string(),
});

export function registerFindProducts(
  server: McpServer,
  db: DbConfig,
  embeddingEnv: EmbeddingEnv,
): void {
  server.registerTool(
    "find_products",
    {
      title: "Find products by meaning",
      description:
        "Read-only. Finds products in the signed-in company's catalog by what they are for, using the " +
        "product descriptions, so it matches meaning rather than exact words. Returns the closest products " +
        "with their descriptions. If nothing is close enough, say the catalog has nothing like it.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ query, limit }) => {
      const embedder = embedderName(embeddingEnv);
      const threshold = productThreshold(embedder);
      const [embedding] = await embedTexts(embeddingEnv, [query]);
      const matches = (await findProductMatches(db, embedding, limit ?? 5)).filter(
        (product) => product.similarity >= threshold,
      );

      if (matches.length === 0) {
        const message =
          `No product in your catalog is close enough to "${query}" (threshold ${threshold}). ` +
          "Tell the user the catalog has nothing like it.";
        return {
          content: [{ type: "text", text: message }],
          structuredContent: { products: [], message },
        };
      }

      return {
        content: [
          {
            type: "text",
            text:
              `Found ${matches.length} product(s):\n` +
              matches
                .map(
                  (product) =>
                    `- ${product.product_name} [similarity ${product.similarity.toFixed(2)}]: ${product.description}`,
                )
                .join("\n"),
          },
        ],
        structuredContent: {
          products: matches,
          message: "Use these products only; the catalog has no exact code search in this step.",
        },
      };
    },
  );
}
