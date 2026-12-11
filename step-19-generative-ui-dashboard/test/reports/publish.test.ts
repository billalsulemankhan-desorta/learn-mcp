import { describe, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import { decidePublish } from "../../src/reports/reports";

/** D1 stand-in: each bound user id maps to its current role (null = removed). */
function fakeMemberD1(roles: Record<string, string | null>): D1Database {
  return {
    prepare() {
      return {
        bind(userId: string) {
          return {
            first: async () => {
              const role = roles[userId];
              return role ? { role } : null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

const ORG = "org-a";
const APPROVER = "user-approver";
const STARTER = "user-starter";

describe("publish authority at run time", () => {
  it("publishes when the approver is still an admin and the starter is a member", async () => {
    const decision = await decidePublish(
      fakeMemberD1({ [APPROVER]: "admin", [STARTER]: "member" }),
      ORG,
      APPROVER,
      STARTER,
    );
    expect(decision.ok).toBe(true);
  });

  it("refuses when the approver was demoted between approval and publish", async () => {
    const decision = await decidePublish(
      fakeMemberD1({ [APPROVER]: "member", [STARTER]: "member" }),
      ORG,
      APPROVER,
      STARTER,
    );
    expect(decision.ok).toBe(false);
    expect(decision.reason).toMatch(/no longer an admin/i);
  });

  it("refuses when the approver was removed", async () => {
    const decision = await decidePublish(
      fakeMemberD1({ [APPROVER]: null, [STARTER]: "member" }),
      ORG,
      APPROVER,
      STARTER,
    );
    expect(decision.ok).toBe(false);
  });

  it("refuses when the starter was removed", async () => {
    const decision = await decidePublish(
      fakeMemberD1({ [APPROVER]: "owner", [STARTER]: null }),
      ORG,
      APPROVER,
      STARTER,
    );
    expect(decision.ok).toBe(false);
    expect(decision.reason).toMatch(/no longer a member/i);
  });

  it("refuses an approval with no approver", async () => {
    const decision = await decidePublish(fakeMemberD1({}), ORG, undefined, STARTER);
    expect(decision.ok).toBe(false);
  });
});
