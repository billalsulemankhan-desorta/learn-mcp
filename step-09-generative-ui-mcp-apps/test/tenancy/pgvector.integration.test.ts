import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import dotenv from "dotenv";
import { runMigrations } from "../../src/db/migrate";
import { forTenant } from "../../src/db/tenant";
import { testEmbed, toVectorLiteral } from "../../src/embeddings";
import {
  findProductMatches,
  replacePolicyDocument,
  searchPolicyPassages,
  type DbConfig,
} from "../../src/db/queries";

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const maybe = connectionString ? describe : describe.skip;

const A = "vector-a";
const B = "vector-b";
const A_RULE = "Alpha company allows a maximum discount of ten percent.";
const B_RULE = "Bravo company allows a maximum discount of five percent.";
const A_PRODUCT = "A vaccine fridge for cold storage";
const B_PRODUCT = "B garden hose for watering";

function dbFor(orgId: string): DbConfig {
  return { databaseUrl: connectionString as string, orgId };
}

async function cleanup(orgId: string): Promise<void> {
  await forTenant({ connectionString: connectionString as string, orgId }, async (client) => {
    await client.query("DELETE FROM sales.policy_passages WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.policy_documents WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.products WHERE org_id = $1", [orgId]);
    await client.query("DELETE FROM sales.categories WHERE org_id = $1", [orgId]);
  });
}

async function seed(orgId: string, rule: string, product: string): Promise<void> {
  await cleanup(orgId);
  await forTenant({ connectionString: connectionString as string, orgId }, async (client) => {
    await client.query(
      `INSERT INTO sales.policy_documents (org_id, document_id, title, version)
       VALUES ($1, 'discounts', $2, 1)`,
      [orgId, `${orgId} discounts`],
    );
    await client.query(
      `INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding)
       VALUES ($1, 'discounts', 1, $2, $3::vector)`,
      [orgId, rule, toVectorLiteral(testEmbed(rule))],
    );
    await client.query(
      `INSERT INTO sales.categories (org_id, category_id, category_name) VALUES ($1, 9001, 'Storage')`,
      [orgId],
    );
    await client.query(
      `INSERT INTO sales.products (org_id, product_id, product_name, category_id, catalog_price, description, description_embedding)
       VALUES ($1, 9001, $2, 9001, 100, $3, $4::vector)`,
      [orgId, `${orgId} product`, product, toVectorLiteral(testEmbed(product))],
    );
  });
}

maybe("pgvector tenant isolation (real Postgres)", () => {
  beforeAll(async () => {
    await runMigrations(connectionString as string, path.resolve(process.cwd(), "db/migrations"));
    await seed(A, A_RULE, A_PRODUCT);
    await seed(B, B_RULE, B_PRODUCT);
  }, 180_000);

  afterAll(async () => {
    await cleanup(A).catch(() => {});
    await cleanup(B).catch(() => {});
  });

  it("never returns another company's passage for the same question", async () => {
    const [embedding] = [testEmbed("maximum discount for a new customer")];

    const fromA = await searchPolicyPassages(dbFor(A), embedding, 3);
    expect(fromA.length).toBeGreaterThan(0);
    expect(fromA.map((passage) => passage.content)).toContain(A_RULE);
    expect(fromA.map((passage) => passage.content)).not.toContain(B_RULE);

    const fromB = await searchPolicyPassages(dbFor(B), embedding, 3);
    expect(fromB.map((passage) => passage.content)).toContain(B_RULE);
    expect(fromB.map((passage) => passage.content)).not.toContain(A_RULE);
  });

  it("never returns another company's product", async () => {
    const embedding = testEmbed("keeping vaccines cold");

    const fromA = await findProductMatches(dbFor(A), embedding, 5);
    expect(fromA.map((product) => product.description)).toContain(A_PRODUCT);
    expect(fromA.map((product) => product.description)).not.toContain(B_PRODUCT);

    const fromB = await findProductMatches(dbFor(B), embedding, 5);
    expect(fromB.map((product) => product.description)).toContain(B_PRODUCT);
    expect(fromB.map((product) => product.description)).not.toContain(A_PRODUCT);
  });

  it("replaces a document's passages and increments its version", async () => {
    const first = await replacePolicyDocument(dbFor(A), {
      documentId: "returns",
      title: "Returns",
      passages: [{ content: "Returns within 30 days.", embedding: testEmbed("Returns within 30 days.") }],
    });
    const second = await replacePolicyDocument(dbFor(A), {
      documentId: "returns",
      title: "Returns",
      passages: [{ content: "Returns within 14 days.", embedding: testEmbed("Returns within 14 days.") }],
    });
    expect(first.version).toBe(1);
    expect(second.version).toBe(2);

    const passages = await searchPolicyPassages(dbFor(A), testEmbed("returns days"), 10);
    const returns = passages.filter((passage) => passage.document_id === "returns");
    expect(returns).toHaveLength(1);
    expect(returns[0].content).toBe("Returns within 14 days.");
  });
});
