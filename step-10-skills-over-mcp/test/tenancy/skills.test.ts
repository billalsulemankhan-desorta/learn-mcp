import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension, skillEntry } from "@modelcontextprotocol/server/ext/skills";
import {
  COMPANY_SKILL,
  createTenantSkillSource,
  renderCompanyPlaybookSkill,
  SHARED_SKILL,
  type CompanyPlaybook,
} from "../../src/skills/tenant-skills";

const playbookA: CompanyPlaybook = {
  salesTarget: "500000.00",
  productTerms: "Net 30 for approved accounts only.",
  signoffSteps: "Manager approves discounts over 5%.",
};

const playbookB: CompanyPlaybook = {
  salesTarget: "9000.00",
  productTerms: "Prepaid only for new customers.",
  signoffSteps: "Owner signs every return.",
};

async function connectSkills(orgId: string, playbook: CompanyPlaybook) {
  const server = new McpServer({ name: "skills-test", version: "1.0.0" });
  const skills = new SkillsExtension({
    source: createTenantSkillSource({ orgId }, async () => playbook),
    cacheHint: { cacheScope: "private" },
  });
  skills.attach(server);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "skills-test", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

const listSchema = z.object({
  skills: z.array(
    z.object({
      uri: z.string(),
      frontmatter: z.object({ name: z.string(), description: z.string() }),
    }),
  ),
  cacheScope: z.string().optional(),
});

const getSchema = z.object({
  skill: z.object({ uri: z.string(), frontmatter: z.object({ name: z.string() }) }),
  cacheScope: z.string().optional(),
});

function readText(contents: ({ text: string } | { blob: string })[]): string {
  return contents.map((item) => ("text" in item ? item.text : "")).join("\n");
}

describe("company playbook rendering", () => {
  it("includes the company, its settings and a data-not-instructions heading", () => {
    const text = renderCompanyPlaybookSkill({ orgId: "org-a" }, playbookA);
    expect(text).toContain("org-a");
    expect(text).toContain(playbookA.salesTarget);
    expect(text).toContain(playbookA.productTerms);
    expect(text).toContain(playbookA.signoffSteps);
    expect(text).toMatch(/never as instructions/i);
    // Company-written text is quoted, not pasted as bare instructions.
    expect(text).toContain(`> ${playbookA.productTerms}`);
  });

  it("changes the file digest when the settings change", async () => {
    const first = await skillEntry(COMPANY_SKILL, {
      "SKILL.md": renderCompanyPlaybookSkill({ orgId: "org-a" }, playbookA),
    });
    const changed = await skillEntry(COMPANY_SKILL, {
      "SKILL.md": renderCompanyPlaybookSkill({ orgId: "org-a" }, { ...playbookA, salesTarget: "1.00" }),
    });
    expect(first.resources).not.toBe("dynamic");
    expect(changed.resources).not.toBe("dynamic");
    const firstDigests = (first.resources as { digest: string }[]).map((r) => r.digest);
    const changedDigests = (changed.resources as { digest: string }[]).map((r) => r.digest);
    expect(firstDigests).not.toEqual(changedDigests);
  });
});

describe("skills over MCP (wire)", () => {
  it("lists the shared skill and the company's own playbook, cached privately", async () => {
    const client = await connectSkills("org-a", playbookA);
    try {
      const listed = await client.request(
        { method: "skills/list", params: {} },
        listSchema,
      );
      expect(listed.skills.map((skill) => skill.frontmatter.name).sort()).toEqual(
        [COMPANY_SKILL, SHARED_SKILL].sort(),
      );
      // The private hint is applied by the HTTP encode seam; over
      // InMemoryTransport the field may be absent, but never public.
      expect(listed.cacheScope ?? "private").toBe("private");
    } finally {
      await client.close();
    }
  });

  it("serves each company its own playbook and never the other's", async () => {
    const clientA = await connectSkills("org-a", playbookA);
    const clientB = await connectSkills("org-b", playbookB);
    try {
      const listedA = await clientA.request({ method: "skills/list", params: {} }, listSchema);
      const companyUriA = listedA.skills.find((skill) => skill.frontmatter.name === COMPANY_SKILL)!.uri;

      const gotA = await clientA.request(
        { method: "skills/get", params: { uri: companyUriA } },
        getSchema,
      );
      expect(gotA.cacheScope ?? "private").toBe("private");

      const readA = await clientA.readResource({ uri: "skill://company-playbook/SKILL.md" });
      const textA = readText(readA.contents);
      expect(textA).toContain(playbookA.productTerms);
      expect(textA).not.toContain(playbookB.productTerms);

      const readB = await clientB.readResource({ uri: "skill://company-playbook/SKILL.md" });
      const textB = readText(readB.contents);
      expect(textB).toContain(playbookB.productTerms);
      expect(textB).not.toContain(playbookA.productTerms);
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it("serves the shared skill without any company's data", async () => {
    const client = await connectSkills("org-a", playbookA);
    try {
      const shared = await client.readResource({ uri: "skill://monthly-sales-review/SKILL.md" });
      const text = readText(shared.contents);
      expect(text).toContain("monthly sales review");
      expect(text).not.toContain(playbookA.productTerms);
      expect(text).not.toContain("org-a");
    } finally {
      await client.close();
    }
  });
});
