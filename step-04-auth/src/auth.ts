import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { organization } from "better-auth/plugins/organization";
import { sso } from "@better-auth/sso";
import type { D1Database } from "@cloudflare/workers-types";

export interface AuthEnv {
  learn_mcp_step_04_auth?: D1Database;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
}

const sharedPlugins = [
  organization(),
  sso(),
  jwt(),
];

const authHooks = {
  databaseHooks: {
    user: {
      create: {
        after: async (user: { id: string; name?: string | null; email: string }, ctx: any) => {
          const adapter = ctx?.context?.adapter;
          if (!adapter) return;

          const orgId = crypto.randomUUID();
          const memberId = crypto.randomUUID();
          const baseName = (user.name?.trim() || user.email.split("@")[0] || "Personal").slice(0, 60);
          const slug = `${baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${orgId.slice(0, 6)}`;

          await adapter.create({
            model: "organization",
            data: {
              id: orgId,
              name: `${baseName}'s Workspace`,
              slug,
              createdAt: new Date(),
            },
          });

          await adapter.create({
            model: "member",
            data: {
              id: memberId,
              organizationId: orgId,
              userId: user.id,
              role: "owner",
              createdAt: new Date(),
            },
          });
        },
      },
    },
  },
};

export function createAuth(env?: AuthEnv) {
  return betterAuth({
    ...(env?.learn_mcp_step_04_auth ? { database: env.learn_mcp_step_04_auth } : {}),
    secret: env?.BETTER_AUTH_SECRET ?? "dev-secret-change-this-to-a-32-char-secret",
    baseURL: env?.BETTER_AUTH_URL ?? "http://localhost:8787",
    emailAndPassword: {
      enabled: true,
    },
    plugins: sharedPlugins,
    ...authHooks,
  });
}