import { describe, expect, it } from "vitest";
import {
  DASHBOARD_INTENT_IDS,
  DASHBOARD_TOOL_INTENT_IDS,
  INTENT_CATALOG,
} from "../../src/dashboard/intents";
import { WIDGET_URIS } from "../../src/widgets/uris";
import dashboardSet from "../../evals/dashboard.json";

describe("the intent catalog", () => {
  it("has one entry per id, each with an example, a tool and a widget", () => {
    expect(new Set(DASHBOARD_INTENT_IDS).size).toBe(DASHBOARD_INTENT_IDS.length);
    for (const id of DASHBOARD_INTENT_IDS) {
      const spec = INTENT_CATALOG[id];
      expect(spec.example.length, id).toBeGreaterThan(0);
      expect(spec.tools.length, id).toBeGreaterThan(0);
      expect(spec.widgets.length, id).toBeGreaterThan(0);
      for (const widget of spec.widgets) {
        expect(WIDGET_URIS, `${id} -> ${widget}`).toContain(widget);
      }
    }
  });

  it("lets get_sales_dashboard render only its own intents", () => {
    for (const id of DASHBOARD_TOOL_INTENT_IDS) {
      expect(INTENT_CATALOG[id].tools, id).toContain("get_sales_dashboard");
    }
    const other = DASHBOARD_INTENT_IDS.filter((id) => !DASHBOARD_TOOL_INTENT_IDS.includes(id as never));
    expect(other.length).toBeGreaterThan(0);
    for (const id of other) {
      expect(INTENT_CATALOG[id].tools, id).not.toContain("get_sales_dashboard");
    }
  });
});

describe("the dashboard eval set", () => {
  it("has 20 unique, realistic prompts", () => {
    expect(dashboardSet.prompts).toHaveLength(20);
    expect(new Set(dashboardSet.prompts.map((prompt) => prompt.id)).size).toBe(20);
    for (const prompt of dashboardSet.prompts) {
      expect(prompt.prompt.length, prompt.id).toBeGreaterThan(10);
      expect(prompt.expect.tools.length, prompt.id).toBeGreaterThan(0);
      expect(prompt.expect.widgets.length, prompt.id).toBeGreaterThan(0);
    }
  });

  it("expects an intent exactly when the tool is get_sales_dashboard", () => {
    for (const prompt of dashboardSet.prompts) {
      if (prompt.expect.tools.includes("get_sales_dashboard")) {
        expect(prompt.expect.intent, prompt.id).toBeTruthy();
        expect(DASHBOARD_TOOL_INTENT_IDS, prompt.id).toContain(prompt.expect.intent as never);
      } else {
        expect(prompt.expect.intent, prompt.id).toBeUndefined();
      }
    }
  });

  it("covers every dashboard intent at least once", () => {
    const seen = new Set(dashboardSet.prompts.map((prompt) => prompt.expect.intent));
    for (const id of DASHBOARD_TOOL_INTENT_IDS) expect(seen, id).toContain(id);
  });
});
