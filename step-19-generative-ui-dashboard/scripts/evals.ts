import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

/**
 * The eval set, in two parts (see step 17's README):
 *
 * 1. Choice-only: reads the tool definitions from the staging server's
 *    tools/list, sends each prompt to the Claude API with those definitions,
 *    and checks which tool and arguments the model chose. Nothing runs.
 * 2. Read-only run: attaches the staging server through the Claude API's MCP
 *    connector for a few safe prompts, so the tools really run. Write tools
 *    stay out of it; widgets are checked in the manual pass.
 *
 * Needs in .dev.vars: ANTHROPIC_API_KEY, STAGING_MCP_URL and STAGING_MCP_TOKEN.
 * Optional: EVAL_MODEL (default below), EVAL_LIMIT (run only the first N),
 * EVAL_MIN_PASS_RATE (0-1, default 1: the CI eval gate sets it so a release is
 * blocked when the pass rate drops below it).
 *
 * This script costs a little money per run. With no API credits, do the full
 * manual pass instead (the step's submission checklist says how).
 */

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
// The MCP connector was a beta feature; if the Claude API drops the header,
// remove it here (see platform.claude.com/docs/en/agents-and-tools/mcp-connector).
const MCP_CONNECTOR_BETA = "mcp-client-2025-04-04";

const API_KEY = process.env.ANTHROPIC_API_KEY;
const STAGING_URL = process.env.STAGING_MCP_URL;
const STAGING_TOKEN = process.env.STAGING_MCP_TOKEN;
const MODEL = process.env.EVAL_MODEL ?? "claude-sonnet-4-5";
const LIMIT = Number(process.env.EVAL_LIMIT ?? 0);
// The share of prompts that must pass for the run to count as a pass. The
// default is strict (all of them); CI lowers it only with a written reason.
const MIN_PASS_RATE = Number(process.env.EVAL_MIN_PASS_RATE ?? 1);

interface Expectation {
  tool: string | null;
  arguments?: Record<string, unknown>;
  argumentKeys?: string[];
  widget?: string;
  alsoAccept?: string[];
  note?: string;
}

interface EvalPrompt {
  id: string;
  persona: string;
  prompt: string;
  expect: Expectation;
  runAgainstStaging?: boolean;
}

interface EvalFile {
  about: string;
  prompts: EvalPrompt[];
}

interface ToolDefinition {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  _meta?: { ui?: { resourceUri?: string } };
}

interface ClaudeBlock {
  type: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface ClaudeReply {
  content?: ClaudeBlock[];
  stop_reason?: string;
}

function requireConfig(): void {
  const missing: string[] = [];
  if (!API_KEY) missing.push("ANTHROPIC_API_KEY");
  if (!STAGING_URL) missing.push("STAGING_MCP_URL");
  if (!STAGING_TOKEN) missing.push("STAGING_MCP_TOKEN");
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(", ")}. Put them in .dev.vars (never commit it) or the environment.\n` +
        "STAGING_MCP_URL is your deployed server's /mcp URL; STAGING_MCP_TOKEN is an OAuth access token for it.\n" +
        "With no API credits, skip this script and do the full manual pass instead (see README).",
    );
  }
}

async function callClaude(
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Promise<ClaudeReply> {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": API_KEY as string,
      "anthropic-version": API_VERSION,
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as ClaudeReply & { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(`Claude API ${response.status}: ${json.error?.message ?? JSON.stringify(json)}`);
  }
  return json;
}

/** Reads the staging server's tools/list, the definitions the model will see. */
async function stagingTools(): Promise<ToolDefinition[]> {
  const client = new Client({ name: "stockroom-evals", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(STAGING_URL as string), {
    authProvider: { token: async () => STAGING_TOKEN as string },
  });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    return tools as unknown as ToolDefinition[];
  } finally {
    await client.close();
  }
}

/** Every key in `expected` must be present in `actual` with the same value. */
function matchesSubset(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return actual === expected;
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((value, index) => matchesSubset(actual[index], value))
    );
  }
  if (typeof actual !== "object" || actual === null || Array.isArray(actual)) return false;
  return Object.entries(expected as Record<string, unknown>).every(([key, value]) =>
    matchesSubset((actual as Record<string, unknown>)[key], value),
  );
}

function checkChoice(expect: Expectation, block: ClaudeBlock | undefined): string | null {
  if (!expect.tool) {
    return block ? `expected no tool, got ${block.name}` : null;
  }
  if (!block) return "the model called no tool";
  const accepted = [expect.tool, ...(expect.alsoAccept ?? [])];
  if (!accepted.includes(block.name ?? "")) {
    return `expected ${accepted.join(" or ")}, got ${block.name}`;
  }
  const input = block.input ?? {};
  for (const key of expect.argumentKeys ?? []) {
    if (!(key in input)) return `missing argument "${key}"`;
  }
  for (const [key, value] of Object.entries(expect.arguments ?? {})) {
    if (!matchesSubset(input[key], value)) {
      return `argument "${key}" was ${JSON.stringify(input[key])}, expected ${JSON.stringify(value)}`;
    }
  }
  return null;
}

function widgetOf(tools: ToolDefinition[], toolName: string | undefined): string | undefined {
  if (!toolName) return undefined;
  return tools.find((tool) => tool.name === toolName)?._meta?.ui?.resourceUri;
}

interface ChoiceResult {
  prompt: EvalPrompt;
  chosen?: string;
  args?: Record<string, unknown>;
  failure: string | null;
  widget: string | null;
}

async function runChoiceOnly(
  prompts: EvalPrompt[],
  tools: ToolDefinition[],
): Promise<ChoiceResult[]> {
  const definitions = tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.inputSchema,
  }));

  const results: ChoiceResult[] = [];
  for (const prompt of prompts) {
    const reply = await callClaude({
      model: MODEL,
      max_tokens: 1024,
      tools: definitions,
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: prompt.prompt }],
    });
    const block = reply.content?.find((entry) => entry.type === "tool_use");
    const failure = checkChoice(prompt.expect, block);
    const widget = widgetOf(tools, block?.name);
    const widgetFailure =
      prompt.expect.widget && widget !== prompt.expect.widget
        ? `widget: expected ${prompt.expect.widget}, the tool declares ${widget ?? "none"}`
        : null;

    results.push({
      prompt,
      chosen: block?.name,
      args: block?.input,
      failure: failure ?? widgetFailure,
      widget: widget ?? null,
    });
    console.log(
      `${failure ?? widgetFailure ? "FAIL" : "PASS"} ${prompt.id}: ` +
        `${block?.name ?? "(no tool)"}${failure ? ` - ${failure}` : ""}${widgetFailure ? ` - ${widgetFailure}` : ""}`,
    );
  }
  return results;
}

interface ConnectorResult {
  prompt: EvalPrompt;
  blocks: string[];
  failure: string | null;
}

/** Part 2: the staging server attached, so the chosen tools really run. */
async function runConnector(prompts: EvalPrompt[]): Promise<ConnectorResult[]> {
  const results: ConnectorResult[] = [];
  for (const prompt of prompts) {
    const reply = await callClaude(
      {
        model: MODEL,
        max_tokens: 1024,
        mcp_servers: [
          {
            type: "url",
            url: STAGING_URL,
            name: "stockroom",
            authorization_token: STAGING_TOKEN,
          },
        ],
        messages: [{ role: "user", content: prompt.prompt }],
      },
      { "anthropic-beta": MCP_CONNECTOR_BETA },
    );

    const blocks = (reply.content ?? []).map((entry) =>
      entry.type === "mcp_tool_use" ? `mcp_tool_use:${entry.name ?? "?"}` : entry.type,
    );
    const usedExpected = (reply.content ?? []).some(
      (entry) =>
        entry.type === "mcp_tool_use" &&
        [prompt.expect.tool, ...(prompt.expect.alsoAccept ?? [])].includes(entry.name ?? ""),
    );
    results.push({
      prompt,
      blocks,
      failure: usedExpected ? null : `expected ${prompt.expect.tool} to run; blocks: ${blocks.join(", ") || "none"}`,
    });
    console.log(`${usedExpected ? "PASS" : "FAIL"} ${prompt.id} (MCP connector): ${blocks.join(", ")}`);
  }
  return results;
}

function markdownTable(header: string[], rows: string[][]): string {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((cell) => cell.replace(/\|/g, "\\|")).join(" | ")} |`),
  ].join("\n");
}

async function writeResults(
  choice: ChoiceResult[],
  connector: ConnectorResult[],
): Promise<void> {
  const passed = choice.filter((result) => !result.failure).length;
  const connectorPassed = connector.filter((result) => !result.failure).length;
  const total = choice.length + connector.length;
  const passRate = total === 0 ? 1 : (passed + connectorPassed) / total;
  const lines: string[] = [
    "# Eval results",
    "",
    `Automated run: ${new Date().toISOString()}, model \`${MODEL}\`.`,
    "",
    `- Choice-only: **${passed}/${choice.length}** prompts chose the expected tool and arguments.`,
    `- MCP connector (read-only): **${connectorPassed}/${connector.length}** prompts ran the expected tool.`,
    `- Pass rate: **${Math.round(passRate * 100)}%** (CI blocks a release below ${Math.round(MIN_PASS_RATE * 100)}%).`,
    "",
    "## Automated choice-only run",
    "",
    markdownTable(
      ["Prompt", "Expected", "Chosen", "Result"],
      choice.map((result) => [
        result.prompt.id,
        result.prompt.expect.tool ?? "(no tool)",
        result.chosen ?? "(no tool)",
        result.failure ?? "pass",
      ]),
    ),
    "",
    "## MCP connector run (read-only prompts)",
    "",
    markdownTable(
      ["Prompt", "Expected", "Blocks seen", "Result"],
      connector.map((result) => [
        result.prompt.id,
        result.prompt.expect.tool ?? "(no tool)",
        result.blocks.join(", "),
        result.failure ?? "pass",
      ]),
    ),
    "",
    "The manual pass in claude.ai (or Claude Desktop) and ChatGPT is recorded by hand",
    "in `evals/results.md`; widgets can only be checked there.",
    "",
  ];
  await writeFile(path.resolve(process.cwd(), "evals/results-automated.md"), lines.join("\n"), "utf8");
  console.log("\nWrote evals/results-automated.md. Record the manual pass in evals/results.md.");
}

async function main(): Promise<void> {
  requireConfig();
  if (!(MIN_PASS_RATE >= 0 && MIN_PASS_RATE <= 1)) {
    throw new Error("EVAL_MIN_PASS_RATE must be between 0 and 1 (for example 0.9).");
  }
  const file = JSON.parse(
    await readFile(path.resolve(process.cwd(), "evals/prompts.json"), "utf8"),
  ) as EvalFile;
  const prompts = LIMIT > 0 ? file.prompts.slice(0, LIMIT) : file.prompts;

  console.log(`Reading tools/list from ${STAGING_URL} ...`);
  const tools = await stagingTools();
  console.log(`${tools.length} tool(s) found. Part 1: choice-only, ${prompts.length} prompt(s).\n`);
  const choice = await runChoiceOnly(prompts, tools);

  const connectorPrompts = prompts.filter((prompt) => prompt.runAgainstStaging);
  console.log(`\nPart 2: MCP connector, ${connectorPrompts.length} read-only prompt(s).\n`);
  const connector = connectorPrompts.length > 0 ? await runConnector(connectorPrompts) : [];

  await writeResults(choice, connector);

  const failures =
    choice.filter((result) => result.failure).length +
    connector.filter((result) => result.failure).length;
  const total = choice.length + connector.length;
  const passRate = total === 0 ? 1 : (total - failures) / total;
  console.log(
    `\nPass rate: ${Math.round(passRate * 100)}% (minimum ${Math.round(MIN_PASS_RATE * 100)}%).`,
  );
  if (passRate < MIN_PASS_RATE) {
    console.error(
      `\n${failures} eval(s) failed and the pass rate is below the minimum. ` +
        "Read evals/results-automated.md, then review the tool descriptions.",
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Evals did not run:", err instanceof Error ? err.message : err);
  process.exit(1);
});
