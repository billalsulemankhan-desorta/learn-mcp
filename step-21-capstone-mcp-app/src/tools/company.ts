import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { WriteLimitCheck } from "../durable/user-state-client";
import type { CompanyDirectory } from "../company-directory";
import { readSettings, writeSettings, type CompanySettingsDeps } from "../company-settings";
import { inventoryRole, isManager, type TenantContext } from "../tenant";

export interface CompanyToolDeps extends CompanySettingsDeps {
  tenant: TenantContext;
  directory: CompanyDirectory;
  checkWriteLimit?: WriteLimitCheck;
}

function forbidden(role: string, tool: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Forbidden (403): ${tool} requires the manager role. You are "${inventoryRole(role)}" in this company.`,
      },
    ],
  };
}

const companySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  role: z.string(),
  isCurrent: z.boolean(),
});

const settingsSchema = z.object({
  org_id: z.string(),
  currency: z.string(),
  fiscal_year_start_month: z.number(),
  low_stock_buffer_pct: z.number(),
  default_lead_time_days: z.number(),
  reorder_rules: z.string(),
  approver_roles: z.string(),
  updated_at: z.string(),
});

export function registerCompanyTools(server: McpServer, deps: CompanyToolDeps): void {
  const { tenant, directory } = deps;

  server.registerTool(
    "list_my_companies",
    {
      title: "List my companies",
      description:
        "Read-only. Lists every company you belong to, with your role and which one this connection is using. " +
        "To work in another company, reconnect the MCP client and pick it: no tool can switch the company a token speaks for.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        currentCompanyId: z.string(),
        companies: z.array(companySchema),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const companies = (await directory.listCompanies(tenant.userId)).map((company) => ({
        ...company,
        isCurrent: company.id === tenant.orgId,
      }));
      const lines = companies.map(
        (company) =>
          `- ${company.name} (${company.id}) role=${company.role}${company.isCurrent ? " [current]" : ""}`,
      );
      return {
        content: [
          {
            type: "text",
            text:
              `You belong to ${companies.length} company(ies):\n${lines.join("\n")}\n\n` +
              "This connection speaks for one company only. To use another, reconnect the client and choose it there.",
          },
        ],
        structuredContent: { currentCompanyId: tenant.orgId, companies },
      };
    },
  );

  server.registerTool(
    "get_company_settings",
    {
      title: "Get company settings",
      description:
        "Read-only. Returns the current company's settings: currency, fiscal year start month, low-stock buffer, default lead time, and the reorder rules and approver roles the weekly-reorder-review skill reads. Cached in Workers KV under the company's own key.",
      inputSchema: z.object({}),
      outputSchema: z.object({ settings: settingsSchema, source: z.enum(["cache", "database"]) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const result = await readSettings(deps);
      return {
        content: [
          {
            type: "text",
            text:
              `Settings for ${tenant.orgId} (from ${result.source}): ` +
              `currency=${result.settings.currency}, fiscal year starts month ${result.settings.fiscal_year_start_month}, ` +
              `low-stock buffer=${result.settings.low_stock_buffer_pct}%, default lead time=${result.settings.default_lead_time_days} days, ` +
              `approvers=${result.settings.approver_roles}.`,
          },
        ],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "update_company_settings",
    {
      title: "Update company settings",
      description:
        "Manager only. Updates the current company's currency, fiscal year start, low-stock buffer, default lead time, reorder rules or approver roles, then clears its settings cache. Staff get a 403-style error.",
      inputSchema: z.object({
        currency: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as PKR or USD.")
          .optional(),
        fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
        lowStockBufferPct: z.number().int().min(0).max(100).optional(),
        defaultLeadTimeDays: z.number().int().min(0).max(120).optional(),
        reorderRules: z
          .string()
          .trim()
          .max(1000)
          .optional()
          .describe("Company-written playbook text, quoted as data by the skill."),
        approverRoles: z.string().trim().max(200).optional(),
      }),
      outputSchema: z.object({ settings: settingsSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (patch) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "update_company_settings");
      const limited = await deps.checkWriteLimit?.();
      if (limited) return limited;
      if (Object.values(patch).every((value) => value === undefined)) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Nothing to update: pass at least one setting." }],
        };
      }
      const settings = await writeSettings(deps, patch);
      return {
        content: [
          {
            type: "text",
            text:
              `Updated settings for ${tenant.orgId}: currency=${settings.currency}, ` +
              `low-stock buffer=${settings.low_stock_buffer_pct}%, default lead time=${settings.default_lead_time_days} days.`,
          },
        ],
        structuredContent: { settings },
      };
    },
  );

  server.registerTool(
    "invite_member",
    {
      title: "Invite a member",
      description:
        "Manager only. Creates a pending invitation for an email address to join the current company as staff (member) or manager (admin). " +
        "No email is sent: give the invitee the returned accept URL. They accept it on a signed-in page when their verified email matches the invitation.",
      inputSchema: z.object({
        email: z.email().describe("The invitee's email address."),
        role: z.enum(["member", "admin"]).default("member").describe("member = staff, admin = manager."),
      }),
      outputSchema: z.object({
        invitationId: z.string(),
        organizationId: z.string(),
        email: z.string(),
        role: z.string(),
        acceptPath: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ email, role }) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "invite_member");
      const limited = await deps.checkWriteLimit?.();
      if (limited) return limited;

      const normalized = email.trim().toLowerCase();
      const existingUser = await directory.findUserByEmail(normalized);
      if (existingUser) {
        const membership = await directory.findMember(tenant.orgId, existingUser.id);
        if (membership) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: `${normalized} is already a member of this company.` }],
          };
        }
      }

      const invitation = await directory.createInvitation({
        organizationId: tenant.orgId,
        email: normalized,
        role,
        inviterId: tenant.userId,
      });
      const acceptPath = `/accept-invitation?id=${encodeURIComponent(invitation.id)}`;

      return {
        content: [
          {
            type: "text",
            text:
              `Invited ${normalized} as ${role === "admin" ? "manager" : "staff"} to ${tenant.orgId}. No email was sent: ` +
              `share this path with them - ${acceptPath} - and they accept it while signed in with that email.`,
          },
        ],
        structuredContent: {
          invitationId: invitation.id,
          organizationId: tenant.orgId,
          email: normalized,
          role,
          acceptPath,
        },
      };
    },
  );

  server.registerTool(
    "remove_member",
    {
      title: "Remove a member",
      description:
        "Manager only. Removes a member (found by email) from the current company. Their next request is refused because membership is re-checked on every call. You cannot remove yourself or the last manager.",
      inputSchema: z.object({
        email: z.email().describe("The member's email address."),
      }),
      outputSchema: z.object({
        organizationId: z.string(),
        removedUserId: z.string(),
        removedEmail: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ email }) => {
      if (!isManager(tenant.role)) return forbidden(tenant.role, "remove_member");
      const limited = await deps.checkWriteLimit?.();
      if (limited) return limited;

      const normalized = email.trim().toLowerCase();
      const target = await directory.findUserByEmail(normalized);
      if (!target) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `No member with email ${normalized} in this company.` }],
        };
      }
      const membership = await directory.findMember(tenant.orgId, target.id);
      if (!membership) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `No member with email ${normalized} in this company.` }],
        };
      }
      if (target.id === tenant.userId) {
        return {
          isError: true,
          content: [
            { type: "text" as const, text: "You cannot remove yourself. Ask another manager to do it." },
          ],
        };
      }
      if (isManager(membership.role)) {
        const managers = await directory.listAdmins(tenant.orgId);
        if (managers.length <= 1) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "That is the last manager of this company. Promote another member first.",
              },
            ],
          };
        }
      }

      await directory.removeMember(tenant.orgId, target.id);
      return {
        content: [
          {
            type: "text",
            text: `Removed ${normalized} from ${tenant.orgId}. Their next request will be refused.`,
          },
        ],
        structuredContent: {
          organizationId: tenant.orgId,
          removedUserId: target.id,
          removedEmail: normalized,
        },
      };
    },
  );
}
