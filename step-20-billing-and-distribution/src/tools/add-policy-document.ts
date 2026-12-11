import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { embedTexts, type EmbeddingEnv } from "../embeddings";
import { splitPolicyDocument, validatePolicyDocument } from "../policies";
import { replacePolicyDocument, type DbConfig } from "../db/queries";
import { isCompanyAdmin, type TenantContext } from "../tenant";

const input = z.object({
  documentId: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,49}$/, "Use a short slug such as 'discounts' or 'returns-policy'.")
    .describe("A stable id for the document. A new version replaces the old one."),
  title: z.string().trim().min(3).max(120).describe("The document's human title."),
  content: z
    .string()
    .min(1)
    .max(9000)
    .describe(
      "The document text, one rule per numbered line ('1. ...'). Each rule becomes one cited passage.",
    ),
});

const output = z.object({
  documentId: z.string(),
  title: z.string(),
  version: z.number(),
  passages: z.number(),
});

export function registerAddPolicyDocument(
  server: McpServer,
  db: DbConfig,
  embeddingEnv: EmbeddingEnv,
  tenant: TenantContext,
): void {
  server.registerTool(
    "add_policy_document",
    {
      title: "Add or replace a policy document",
      description:
        "Admin only. Splits a policy document into one passage per numbered rule, embeds every passage and " +
        "stores them for the signed-in company, replacing the previous version of that document in one " +
        "transaction. Use it when the user gives you a new or updated policy text.",
      inputSchema: input,
      outputSchema: output,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ documentId, title, content }) => {
      if (!isCompanyAdmin(tenant.role)) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Forbidden (403): add_policy_document requires the admin role. Your role in this company is "${tenant.role}".`,
            },
          ],
        };
      }

      const problem = validatePolicyDocument(content);
      if (problem) {
        return { isError: true, content: [{ type: "text" as const, text: problem }] };
      }

      const rules = splitPolicyDocument(content);
      const embeddings = await embedTexts(embeddingEnv, rules);
      const result = await replacePolicyDocument(db, {
        documentId,
        title,
        passages: rules.map((rule, index) => ({ content: rule, embedding: embeddings[index] })),
      });

      return {
        content: [
          {
            type: "text",
            text:
              `Saved "${title}" (${documentId}) version ${result.version} with ${result.passages} passage(s) ` +
              "for your company. The previous version was replaced.",
          },
        ],
        structuredContent: result,
      };
    },
  );
}
