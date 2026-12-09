import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { searchPolicyPassages } from "../src/db/queries";
import { policyThreshold } from "../src/policies";
import { embedForScript, embedderLabel } from "./node-embedder";

interface EvalQuestion {
  company: "A" | "B";
  question: string;
  expect: { document: string; line: number } | "abstain";
}

interface EvalFile {
  thresholds: { foundInTop3: number; abstainAccuracy: number };
  questions: EvalQuestion[];
}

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
  const orgA = arg("--org-a");
  const orgB = arg("--org-b");
  if (!orgA || !orgB) {
    throw new Error(
      "Usage: npm run eval:retrieval -- --org-a <company A org id> --org-b <company B org id>",
    );
  }

  const evalFile = JSON.parse(
    await readFile(path.resolve(process.cwd(), "evals/retrieval.json"), "utf8"),
  ) as EvalFile;

  const embedder = embedderLabel();
  const threshold = policyThreshold(embedder);
  console.log(`Embedder: ${embedder}, threshold: ${threshold}`);

  let answerable = 0;
  let found = 0;
  let abstainQuestions = 0;
  let abstained = 0;

  for (const item of evalFile.questions) {
    const orgId = item.company === "A" ? orgA : orgB;
    const [embedding] = await embedForScript([item.question]);
    const nearest = await searchPolicyPassages({ databaseUrl: connectionString, orgId }, embedding, 3);
    const passages = nearest.filter((passage) => passage.similarity >= threshold);

    const expected = item.expect;
    if (expected === "abstain") {
      abstainQuestions++;
      const ok = passages.length === 0;
      if (ok) abstained++;
      console.log(`${ok ? "PASS" : "FAIL"} [${item.company}] ${item.question} -> expected abstain, got ${passages.length} passage(s)`);
    } else {
      answerable++;
      const ok = passages.some(
        (passage) => passage.document_id === expected.document && passage.line === expected.line,
      );
      if (ok) found++;
      const got = passages.map((passage) => `${passage.document_id}:${passage.line}`).join(", ") || "abstained";
      console.log(
        `${ok ? "PASS" : "FAIL"} [${item.company}] ${item.question} -> expected ${expected.document}:${expected.line}, got ${got}`,
      );
    }
  }

  const foundRatio = answerable === 0 ? 0 : found / answerable;
  const abstainRatio = abstainQuestions === 0 ? 1 : abstained / abstainQuestions;

  console.log("");
  console.log(`found in top three: ${(foundRatio * 100).toFixed(1)}% (${found}/${answerable}), minimum ${(evalFile.thresholds.foundInTop3 * 100).toFixed(0)}%`);
  console.log(`correct abstentions: ${(abstainRatio * 100).toFixed(1)}% (${abstained}/${abstainQuestions}), minimum ${(evalFile.thresholds.abstainAccuracy * 100).toFixed(0)}%`);

  if (foundRatio < evalFile.thresholds.foundInTop3 || abstainRatio < evalFile.thresholds.abstainAccuracy) {
    console.error("Retrieval got worse: failing the build.");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Eval failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
