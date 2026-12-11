import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { organization } from "better-auth/plugins/organization";
import { sso } from "@better-auth/sso";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { D1Database } from "@cloudflare/workers-types";
import { fetchClientMetadataResource } from "./oauth-network";

export interface AuthEnv {
  learn_mcp_step_12_auth?: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
}

/** One personal company per user, created on first sign-in. */
async function createPersonalCompany(
  db: D1Database,
  user: { id: string; name?: string | null; email: string },
): Promise<string> {
  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const baseName = (user.name?.trim() || user.email.split("@")[0] || "Personal").slice(0, 60);
  const slugBase = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
  const slug = `${slugBase.slice(0, 40)}-${orgId.slice(0, 6)}`;
  const now = new Date().toISOString();

  await db.batch([
    db
      .prepare(
        `INSERT INTO organization (id, name, slug, logo, createdAt, metadata)
         VALUES (?, ?, ?, NULL, ?, NULL)`,
      )
      .bind(orgId, `${baseName}'s Workspace`, slug, now),
    db
      .prepare(
        `INSERT INTO member (id, organizationId, userId, role, createdAt)
         VALUES (?, ?, ?, 'owner', ?)`,
      )
      .bind(memberId, orgId, user.id, now),
  ]);

  return orgId;
}

async function findPersonalCompany(db: D1Database, userId: string): Promise<string | undefined> {
  const row = await db
    .prepare(
      `SELECT organizationId FROM member
       WHERE userId = ?
       ORDER BY createdAt ASC
       LIMIT 1`,
    )
    .bind(userId)
    .first<{ organizationId: string }>();
  return row?.organizationId;
}

export function createAuth(env: AuthEnv, baseUrl: string) {
  const db = env.learn_mcp_step_12_auth;
  if (!db) {
    throw new Error("The learn_mcp_step_12_auth D1 binding is missing.");
  }
  if (!env.BETTER_AUTH_SECRET) {
    throw new Error("BETTER_AUTH_SECRET is not configured.");
  }

  const resource = `${baseUrl.replace(/\/+$/, "")}/mcp`;

  return betterAuth({
    database: db,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: baseUrl,
    // The MCP resource server verifies access tokens itself, so the JWT
    // plugin's token route and session JWT header are not needed.
    disabledPaths: ["/token"],
    emailAndPassword: {
      enabled: true,
    },
    plugins: [
      organization(),
      sso(),
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource,
        // Client ID Metadata Documents are the preferred MCP client identity.
        // Dynamic registration stays available for older clients only.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        // The token carries the company the user connected with. The session
        // stores that company so consent and tokens stay per tenant.
        postLogin: {
          page: "/select-organization",
          shouldRedirect: () => false,
          consentReferenceId: ({ session }) =>
            (session as { activeOrganizationId?: string | null }).activeOrganizationId ?? undefined,
        },
        customAccessTokenClaims: async ({ user, referenceId }) => {
          const orgId = referenceId ?? (user ? await findPersonalCompany(db, user.id) : undefined);
          return orgId ? { org_id: orgId } : {};
        },
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await createPersonalCompany(db, user);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            if (session.activeOrganizationId) return;

            let orgId = await findPersonalCompany(db, session.userId);
            if (!orgId) {
              // Existing users from before the organization plugin was enabled
              // still get a company on their next sign-in.
              const user = await db
                .prepare(`SELECT id, name, email FROM user WHERE id = ? LIMIT 1`)
                .bind(session.userId)
                .first<{ id: string; name: string; email: string }>();
              if (!user) return;
              orgId = await createPersonalCompany(db, user);
            }

            return { data: { ...session, activeOrganizationId: orgId } };
          },
        },
      },
    },
  });
}

