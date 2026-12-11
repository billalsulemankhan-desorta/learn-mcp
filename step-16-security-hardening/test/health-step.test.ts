import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// /health is how a deploy is checked, so it must name this step. Copied steps
// have shipped the previous step's number here before.
describe("/health step", () => {
  it("matches the step number in package.json", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as { name: string };
    const step = pkg.name.match(/step-(\d+)$/)?.[1];
    expect(step).toBeDefined();
    const index = readFileSync(path.resolve(process.cwd(), "src/index.ts"), "utf8");
    expect(index).toContain(`step: "${step}"`);
  });
});
