import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  cosineSimilarity,
  EMBEDDING_DIMENSIONS,
  testEmbed,
  toVectorLiteral,
} from "../../src/embeddings";
import {
  policyThreshold,
  productThreshold,
  splitPolicyDocument,
  validatePolicyDocument,
} from "../../src/policies";

describe("embeddings", () => {
  it("makes a 1,024-number vector", () => {
    const vector = testEmbed("discount for a new customer");
    expect(vector).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(vector.every((value) => Number.isFinite(value))).toBe(true);
  });

  it("is deterministic and ranks shared words closer", () => {
    const question = "maximum discount for a new customer";
    const related = "The maximum discount for a new customer is 10%.";
    const unrelated = "Damaged deliveries are replaced free of charge.";

    expect(testEmbed(question)).toEqual(testEmbed(question));
    expect(cosineSimilarity(testEmbed(question), testEmbed(related))).toBeGreaterThan(
      cosineSimilarity(testEmbed(question), testEmbed(unrelated)),
    );
  });

  it("writes a pgvector literal", () => {
    expect(toVectorLiteral([0.5, -1, 2])).toBe("[0.5,-1,2]");
  });
});

describe("policy documents", () => {
  it("splits one passage per numbered rule", () => {
    const passages = splitPolicyDocument(`
      1. The maximum discount is 10%.
      Continued detail for rule one.
      2) Returns within 30 days.
    `);
    expect(passages).toEqual([
      "The maximum discount is 10%. Continued detail for rule one.",
      "Returns within 30 days.",
    ]);
  });

  it("refuses empty and oversized documents with a clear message", () => {
    expect(validatePolicyDocument("")).toMatch(/no rules/i);
    expect(validatePolicyDocument("1. short rule")).toBeNull();
    expect(validatePolicyDocument("x".repeat(9000))).toMatch(/too large/i);
    expect(
      validatePolicyDocument(Array.from({ length: 41 }, (_, i) => `${i + 1}. rule`).join("\n")),
    ).toMatch(/too many rules/i);
  });

  it("uses a lower threshold for the test embedder", () => {
    expect(policyThreshold("test")).toBeLessThan(policyThreshold("workers-ai"));
    expect(productThreshold("test")).toBeLessThan(productThreshold("workers-ai"));
  });
});

describe("retrieval question set", () => {
  const evalFile = JSON.parse(
    readFileSync(path.resolve(process.cwd(), "evals/retrieval.json"), "utf8"),
  ) as {
    thresholds: { foundInTop3: number; abstainAccuracy: number };
    questions: { company: "A" | "B"; question: string; expect: unknown }[];
  };

  it("has twelve questions, six per company, with five answers and one abstention each", () => {
    expect(evalFile.questions).toHaveLength(12);
    for (const company of ["A", "B"] as const) {
      const own = evalFile.questions.filter((item) => item.company === company);
      expect(own).toHaveLength(6);
      expect(own.filter((item) => item.expect === "abstain")).toHaveLength(1);
    }
  });

  it("sets pass thresholds", () => {
    expect(evalFile.thresholds.foundInTop3).toBeGreaterThan(0);
    expect(evalFile.thresholds.abstainAccuracy).toBeGreaterThan(0);
  });
});
