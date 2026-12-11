import "dotenv/config";
import path from "node:path";
import { forTenant } from "../src/db/tenant";
import { toVectorLiteral } from "../src/embeddings";
import { COMPANY_POLICIES, type CompanyPolicyDocument } from "./policies";
import { embedForScript, embedderLabel } from "./node-embedder";

/**
 * Loads the two companies' policy documents and product-description
 * embeddings.
 *
 *   npm run embed -- --org <company A org id> --org2 <company B org id>
 *
 * Needs DATABASE_URL (owner role) in .dev.vars. Set WORKERS_AI_API_TOKEN (and
 * CLOUDFLARE_ACCOUNT_ID) for the real model; otherwise the deterministic test
 * embedder is used.
 */
function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const dotenv = await import("dotenv");
  dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Put it in .dev.vars (never commit it).");
  }

  const orgA = arg("--org");
  const orgB = arg("--org2");
  if (!orgA || !orgB) {
    throw new Error(
      "Usage: npm run embed -- --org <company A org id> --org2 <company B org id>\n" +
        "Find org ids with: npx wrangler d1 execute learn-mcp-step-08-auth --remote --command \"SELECT id, name FROM organization;\"",
    );
  }

  console.log(`Embedder: ${embedderLabel()}`);

  const targets: [string, (typeof COMPANY_POLICIES)[number]][] = [
    [orgA, COMPANY_POLICIES[0]],
    [orgB, COMPANY_POLICIES[1]],
  ];

  for (const [orgId, company] of targets) {
    // Embed first (network calls), then write in one short transaction.
    const prepared: { document: CompanyPolicyDocument; embeddings: number[][] }[] = [];
    for (const document of company.documents) {
      const embeddings = await embedForScript(document.rules);
      prepared.push({ document, embeddings });
    }

    const products = await forTenant({ connectionString, orgId }, async (client) =>
      (
        await client.query<{ product_id: number; description: string }>(
          "SELECT product_id, description FROM sales.products WHERE org_id = $1 AND description IS NOT NULL",
          [orgId],
        )
      ).rows,
    );
    const productEmbeddings =
      products.length > 0
        ? await embedForScript(products.map((product) => product.description))
        : [];

    await forTenant({ connectionString, orgId }, async (client) => {
      await client.query("DELETE FROM sales.policy_passages WHERE org_id = $1", [orgId]);
      await client.query("DELETE FROM sales.policy_documents WHERE org_id = $1", [orgId]);

      for (const { document, embeddings } of prepared) {
        await client.query(
          `INSERT INTO sales.policy_documents (org_id, document_id, title, version)
           VALUES ($1, $2, $3, 1)`,
          [orgId, document.documentId, document.title],
        );
        for (let index = 0; index < document.rules.length; index++) {
          await client.query(
            `INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding)
             VALUES ($1, $2, $3, $4, $5::vector)`,
            [orgId, document.documentId, index + 1, document.rules[index], toVectorLiteral(embeddings[index])],
          );
        }
      }

      for (let index = 0; index < products.length; index++) {
        await client.query(
          "UPDATE sales.products SET description_embedding = $1::vector WHERE org_id = $2 AND product_id = $3",
          [toVectorLiteral(productEmbeddings[index]), orgId, products[index].product_id],
        );
      }
    });

    const ruleCount = company.documents.reduce((sum, document) => sum + document.rules.length, 0);
    console.log(
      `Loaded ${company.name} into ${orgId}: ${company.documents.length} documents, ${ruleCount} passages, ${products.length} product description(s).`,
    );
  }
}

main().catch((err) => {
  console.error("Embed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
