import { describe, expect, it } from "vitest";
import type { McpServer } from "@modelcontextprotocol/server";
import type { CompanyDirectory } from "../../src/company-directory";
import type { SettingsCache } from "../../src/settings-cache";
import type { TenantContext } from "../../src/tenant";
import { registerCompanyTools } from "../../src/tools/company";

type Handler = (input: Record<string, unknown>) => Promise<{
  isError?: boolean;
  content: { type: string; text?: string }[];
}>;

function captureHandlers(tenant: TenantContext): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool(name: string, _config: unknown, handler: Handler) {
      handlers.set(name, handler);
    },
  } as unknown as McpServer;

  registerCompanyTools(server, {
    tenant,
    directory: {} as CompanyDirectory,
    salesDb: { databaseUrl: "postgresql://unused", orgId: tenant.orgId },
    settingsCache: {
      get: async () => null,
      put: async () => {},
      delete: async () => {},
    } as SettingsCache,
  });

  return handlers;
}

const member: TenantContext = {
  orgId: "org-a",
  userId: "user-1",
  role: "member",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-1",
};

const admin: TenantContext = { ...member, role: "admin" };

function text(result: { content: { type: string; text?: string }[] }): string {
  return result.content.map((item) => item.text ?? "").join("\n");
}

describe("admin-only company tools", () => {
  for (const tool of ["update_company_settings", "invite_member", "remove_member", "update_company_playbook"]) {
    it(`refuses ${tool} for a demoted admin (now a member)`, async () => {
      const handlers = captureHandlers(member);
      const handler = handlers.get(tool);
      expect(handler).toBeTruthy();

      const result = await handler!(
        tool === "update_company_settings"
          ? { currency: "USD" }
          : tool === "update_company_playbook"
            ? { salesTarget: 1000 }
            : tool === "invite_member"
              ? { email: "new@example.com", role: "member" }
              : { email: "someone@example.com" },
      );

      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/Forbidden \(403\)/);
      expect(text(result)).toMatch(/member/);
    });
  }

  it("lets an admin reach the validation of update_company_settings", async () => {
    const handlers = captureHandlers(admin);
    const result = await handlers.get("update_company_settings")!({});
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/Nothing to update/);
  });
});
