import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DASHBOARD_TOOL_INTENT_IDS, INTENT_CATALOG } from "../src/dashboard/intents";
import { WIDGET_URIS } from "../src/widgets/uris";

/**
 * The screen eval: 20 realistic prompts, each with the tool, intent and widget
 * a good answer uses (evals/inventory.json).
 *
 * Three levels, so it is useful before you deploy:
 *
 * 1. Offline (always): every expected tool, intent and widget exists in the
 *    source catalogs. This catches a renamed intent or widget immediately.
 * 2. Deployed surface (STAGING_MCP_URL + STAGING_MCP_TOKEN in .dev.vars): the
 *    server really serves those tools, widgets and intents.
 * 3. Model choice (ANTHROPIC_API_KEY too): each prompt is sent to the Claude
 *    API with the staging tool list; the script records which tool and intent
 *    the model chose. It costs a little and nothing runs on the server.
 *
 * It always writes evals/inventory-results.md with empty Claude and ChatGPT
 * columns for the manual pass, because widgets can only be checked in a host.
 */

interface Expectation {
  tools: string[];
  alsoAcceptTools?: string[];
  argumentKeys?: string[];
  intent?: string;
  skill?: string;
  widgets: string[];
}

interface ScreenPrompt {
  id: string;
  persona: string;
  prompt: string;
  expect: Expectation;
}

interface ScreenFile {
  about: string;
  prompts: ScreenPrompt[];
}

interface ToolDefinition {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  _meta?: { ui?: { resourceUri?: string } };
}

interface ClaudeBlock {
  type: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface ClaudeReply {
  content?: ClaudeBlock[];
}

interface ChoiceResult {
  prompt: ScreenPrompt;
  chosen: string | null;
  intent: string | null;
  widget: string | null;
  failure: string | null;
}

dotenv.config({ path: path.resolve(process.cwd(), ".dev.vars") });

const STAGING_URL = process.env.STAGING_MCP_URL;
const STAGING_TOKEN = process.env.STAGING_MCP_TOKEN;
const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.EVAL_MODEL ?? "claude-sonnet-4-5";

function loadSet(): Promise<ScreenFile> {
  const file = path.resolve(process.cwd(), "evals/inventory.json");
  return readFile(file, "utf8").then((text) => JSON.parse(text) as ScreenFile);
}

function offlineProblems(set: ScreenFile, skillFolders: string[]): string[] {
  const problems: string[] = [];
  const intents = new Set<string>(DASHBOARD_TOOL_INTENT_IDS);
  const widgets = new Set<string>(WIDGET_URIS);
  const tools = new Set<string>();
  for (const spec of Object.values(INTENT_CATALOG)) {
    for (const tool of spec.tools) tools.add(tool);
  }
  tools.add("get_inventory_dashboard");
  tools.add("get_stock_levels");
  tools.add("get_reorder_suggestions");
  tools.add("get_purchase_order");
  tools.add("view_po_draft");
  tools.add("add_to_po_draft");
  tools.add("get_import_status");

  if (set.prompts.length !== 20) problems.push(`expected 20 prompts, found ${set.prompts.length}`);
  const ids = new Set<string>();
  for (const prompt of set.prompts) {
    if (ids.has(prompt.id)) problems.push(`${prompt.id}: duplicate id`);
    ids.add(prompt.id);
    for (const tool of prompt.expect.tools) {
      if (!tools.has(tool)) problems.push(`${prompt.id}: unknown tool ${tool}`);
    }
    for (const widget of prompt.expect.widgets) {
      if (!widgets.has(widget)) problems.push(`${prompt.id}: unknown widget ${widget}`);
    }
    if (prompt.expect.intent && !intents.has(prompt.expect.intent)) {
      problems.push(`${prompt.id}: ${prompt.expect.intent} is not a get_inventory_dashboard intent`);
    }
    if (!prompt.expect.intent && prompt.expect.tools.includes("get_inventory_dashboard")) {
      problems.push(`${prompt.id}: get_inventory_dashboard without an expected intent`);
    }
    if (prompt.expect.skill && !skillFolders.includes(prompt.expect.skill)) {
      problems.push(`${prompt.id}: unknown skill ${prompt.expect.skill}`);
    }
  }
  return problems;
}

async function deployedSurface(
  set: ScreenFile,
): Promise<{ tools: ToolDefinition[]; problems: string[] }> {
  const client = new Client({ name: "inventory-evals", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(STAGING_URL as string), {
    authProvider: { token: async () => STAGING_TOKEN as string },
  });
  await client.connect(transport);
  try {
    const { tools } = (await client.listTools()) as { tools: ToolDefinition[] };
    const { resources } = await client.listResources();
    const servedTools = new Set(tools.map((tool) => tool.name));
    const servedWidgets = new Set(resources.map((resource) => resource.uri));
    const problems: string[] = [];

    const dashboard = tools.find((tool) => tool.name === "get_inventory_dashboard");
    const intentEnum = (
      dashboard?.inputSchema as { properties?: { intent?: { enum?: string[] } } } | undefined
    )?.properties?.intent?.enum;
    for (const intent of DASHBOARD_TOOL_INTENT_IDS) {
      if (!intentEnum?.includes(intent)) problems.push(`get_inventory_dashboard does not accept ${intent}`);
    }
    for (const prompt of set.prompts) {
      for (const tool of prompt.expect.tools) {
        if (!servedTools.has(tool)) problems.push(`${prompt.id}: the server has no tool ${tool}`);
      }
      for (const widget of prompt.expect.widgets) {
        if (!servedWidgets.has(widget)) problems.push(`${prompt.id}: the server has no widget ${widget}`);
      }
    }
    return { tools, problems };
  } finally {
    await client.close();
  }
}

async function callClaude(body: Record<string, unknown>): Promise<ClaudeReply> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": API_KEY as string,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as ClaudeReply & { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(`Claude API ${response.status}: ${json.error?.message ?? JSON.stringify(json)}`);
  }
  return json;
}

function checkChoice(prompt: ScreenPrompt, block: ClaudeBlock | undefined, widget: string | null): string | null {
  const accepted = [prompt.expect.tools[0], ...(prompt.expect.alsoAcceptTools ?? [])];
  if (!block) return "the model called no tool";
  if (!accepted.includes(block.name ?? "")) {
    return `expected ${accepted.join(" or ")}, got ${block.name}`;
  }
  const input = block.input ?? {};
  for (const key of prompt.expect.argumentKeys ?? []) {
    if (!(key in input)) return `missing argument "${key}"`;
  }
  if (prompt.expect.intent && block.name === "get_inventory_dashboard" && input.intent !== prompt.expect.intent) {
    return `intent was ${JSON.stringify(input.intent)}, expected ${prompt.expect.intent}`;
  }
  if (widget !== prompt.expect.widgets[0]) {
    return `widget was ${widget ?? "none"}, expected ${prompt.expect.widgets[0]}`;
  }
  return null;
}

async function runChoices(set: ScreenFile, tools: ToolDefinition[]): Promise<ChoiceResult[]> {
  const definitions = tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.inputSchema,
  }));
  const results: ChoiceResult[] = [];
  for (const prompt of set.prompts) {
    const reply = await callClaude({
      model: MODEL,
      max_tokens: 1024,
      tools: definitions,
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: prompt.prompt }],
    });
    const block = reply.content?.find((entry) => entry.type === "tool_use");
    const widget = tools.find((tool) => tool.name === block?.name)?._meta?.ui?.resourceUri ?? null;
    const intent = typeof block?.input?.intent === "string" ? block.input.intent : null;
    const failure = checkChoice(prompt, block, widget);
    results.push({ prompt, chosen: block?.name ?? null, intent, widget, failure });
    console.log(
      `${failure ? "FAIL" : "PASS"} ${prompt.id}: ${block?.name ?? "(no tool)"}` +
        `${intent ? ` intent=${intent}` : ""}${failure ? ` - ${failure}` : ""}`,
    );
  }
  return results;
}

function markdownTable(header: string[], rows: string[][]): string {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map((entry) => entry.replace(/\|/g, "\\|")).join(" | ")} |`),
  ].join("\n");
}

async function writeResults(
  set: ScreenFile,
  checks: string[],
  choices: ChoiceResult[] | null,
): Promise<void> {
  const lines = [
    "# Inventory screen eval results",
    "",
    `Run: ${new Date().toISOString()}. Prompts: ${set.prompts.length} (evals/inventory.json).`,
    "",
    "## Automated checks",
    "",
    ...(checks.length > 0 ? checks.map((check) => `- ${check}`) : ["- (none)"]),
    "",
    "## Prompt results",
    "",
    markdownTable(
      ["Prompt", "Expected", "Chosen (API)", "Intent", "Widget", "Claude (manual)", "ChatGPT (manual)"],
      set.prompts.map((prompt) => {
        const choice = choices?.find((entry) => entry.prompt.id === prompt.id);
        return [
          prompt.id,
          `${prompt.expect.tools.join(" / ")} -> ${prompt.expect.widgets.join(", ")}`,
          choice?.chosen ?? "not run",
          choice?.intent ?? prompt.expect.intent ?? "-",
          choice?.widget ?? "-",
          "",
          "",
        ];
      }),
    ),
    "",
    "Fill the two manual columns with what you saw in each host: the tool it",
    "called, the widget it rendered, or the problem. The API column checks the",
    "model's choice only; widgets can only be checked in a host.",
    "",
  ];
  await writeFile(path.resolve(process.cwd(), "evals/inventory-results.md"), lines.join("\n"), "utf8");
  console.log("\nWrote evals/inventory-results.md. Record the Claude and ChatGPT passes there.");
}

async function main(): Promise<void> {
  const set = await loadSet();
  const checks: string[] = [];
  const skillFolders = await readdir(path.resolve(process.cwd(), "skills"));

  const offline = offlineProblems(set, skillFolders);
  if (offline.length > 0) {
    checks.push(`The eval set is invalid: ${offline.join("; ")}`);
    await writeResults(set, checks, null);
    process.exitCode = 1;
    return;
  }
  checks.push(`The eval set is valid: ${set.prompts.length} prompts, every tool, intent and widget exists.`);

  let choices: ChoiceResult[] | null = null;
  if (STAGING_URL && STAGING_TOKEN) {
    const surface = await deployedSurface(set);
    if (surface.problems.length > 0) {
      checks.push(`The deployed surface is incomplete: ${surface.problems.join("; ")}`);
      await writeResults(set, checks, null);
      process.exitCode = 1;
      return;
    }
    checks.push("The staging server serves every expected tool, widget and intent.");

    if (API_KEY) {
      console.log(`Running ${set.prompts.length} choice-only prompts against ${MODEL} ...`);
      choices = await runChoices(set, surface.tools);
      const failed = choices.filter((entry) => entry.failure).length;
      checks.push(
        `Choice-only: ${set.prompts.length - failed}/${set.prompts.length} prompts chose the expected tool, intent and widget.`,
      );
      if (failed > 0) process.exitCode = 1;
    } else {
      checks.push("ANTHROPIC_API_KEY is not set: the model-choice run was skipped.");
    }
  } else {
    checks.push(
      "STAGING_MCP_URL / STAGING_MCP_TOKEN are not set: the deployed check and the model-choice run were skipped.",
    );
  }

  await writeResults(set, checks, choices);
}

main().catch((err) => {
  console.error("Inventory evals did not run:", err instanceof Error ? err.message : err);
  process.exit(1);
});
