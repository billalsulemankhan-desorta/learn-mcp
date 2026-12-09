import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CompanyDirectory } from "../company-directory";
import { readSettings, writeSettings, type CompanySettingsDeps } from "../company-settings";
import { isCompanyAdmin, type TenantContext } from "../tenant";

export interface CompanyToolDeps extends CompanySettingsDeps {
  tenant: TenantContext;
  directory: CompanyDirectory;
}

function forbidden(role: string, tool: string) {
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: `Forbidden (403): ${tool} requires the admin role. Your role in this company is "${role}".`,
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
  sales_threshold: z.string(),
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
        "Read-only. Returns the current company's settings (currency, fiscal year start month, sales threshold). " +
        "Cached in Workers KV under the company's own key.",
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
              `sales threshold=${result.settings.sales_threshold}.`,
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
        "Admin only. Updates the current company's currency, fiscal year start month and/or sales threshold, " +
        "then clears its settings cache. Members get a 403-style error.",
      inputSchema: z.object({
        currency: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as PKR or USD.")
          .optional(),
        fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
        salesThreshold: z.number().min(0).max(1_000_000_000).optional(),
      }),
      outputSchema: z.object({ settings: settingsSchema }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (patch) => {
      if (!isCompanyAdmin(tenant.role)) return forbidden(tenant.role, "update_company_settings");
      if (patch.currency === undefined && patch.fiscalYearStartMonth === undefined && patch.salesThreshold === undefined) {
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
              `fiscal year starts month ${settings.fiscal_year_start_month}, sales threshold=${settings.sales_threshold}.`,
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
        "Admin only. Creates a pending invitation for an email address to join the current company. " +
        "No email is sent: give the invitee the returned accept URL. They accept it on a signed-in page " +
        "when their verified email matches the invitation.",
      inputSchema: z.object({
        email: z.email().describe("The invitee's email address."),
        role: z.enum(["member", "admin"]).default("member").describe("The role they get when they accept."),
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
      if (!isCompanyAdmin(tenant.role)) return forbidden(tenant.role, "invite_member");

      const normalized = email.trim().toLowerCase();
      const existingUser = await directory.findUserByEmail(normalized);
      if (existingUser) {
        const membership = await directory.findMember(tenant.orgId, existingUser.id);
        if (membership) {
          return {
            isError: true,
            content: [
              { type: "text" as const, text: `${normalized} is already a member of this company.` },
            ],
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
              `Invited ${normalized} as ${role} to ${tenant.orgId}. No email was sent: ` +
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
        "Admin only. Removes a member (found by email) from the current company. Their next request is refused " +
        "because membership is re-checked on every call. You cannot remove yourself or the last admin.",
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
      if (!isCompanyAdmin(tenant.role)) return forbidden(tenant.role, "remove_member");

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
            { type: "text" as const, text: "You cannot remove yourself. Ask another admin to do it." },
          ],
        };
      }
      if (membership.role === "owner" || membership.role === "admin") {
        const admins = await directory.listAdmins(tenant.orgId);
        if (admins.length <= 1) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "That is the last admin of this company. Promote another member first.",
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

  server.registerTool(
    "update_company_playbook",
    {
      title: "Update the company playbook",
      description:
        "Admin only. Sets the company's monthly sales target, product terms and sign-off rules. " +
        "The company-playbook skill is rebuilt from these values on the next request, and its " +
        "digest changes so clients ask for approval again. Members get a 403-style error. " +
        "The text is stored as data and quoted in the skill, never treated as instructions.",
      inputSchema: z.object({
        salesTarget: z.number().min(0).max(1_000_000_000).optional(),
        productTerms: z.string().trim().max(500).optional(),
        signoffSteps: z.string().trim().max(500).optional(),
      }),
      outputSchema: z.object({ settings: settingsSchema }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (patch) => {
      if (!isCompanyAdmin(tenant.role)) return forbidden(tenant.role, "update_company_playbook");
      if (
        patch.salesTarget === undefined &&
        patch.productTerms === undefined &&
        patch.signoffSteps === undefined
      ) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: "Nothing to update: pass at least one field." }],
        };
      }
      const settings = await writeSettings(deps, patch);
      return {
        content: [
          {
            type: "text",
            text:
              `Updated the playbook for ${tenant.orgId}: target=${settings.sales_target}, ` +
              `terms ${settings.product_terms.length} chars, sign-off ${settings.signoff_steps.length} chars.`,
          },
        ],
        structuredContent: { settings },
      };
    },
  );
}
