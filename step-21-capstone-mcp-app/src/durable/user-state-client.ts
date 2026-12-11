import { tenantObjectName, type TenantContext } from "../tenant";
import type { Draft, DraftHeader, DraftItem } from "./draft";
import type { WriteTokenResult } from "./rate-limit";

/** The RPC surface of one user's UserState object. */
export interface UserStateStub {
  addItem(item: DraftItem, header?: DraftHeader): Promise<Draft>;
  removeItem(productId: number): Promise<Draft | null>;
  view(): Promise<Draft | null>;
  clear(): Promise<void>;
  beginSubmit(): Promise<Draft | null>;
  endSubmit(saved: boolean): Promise<void>;
  takeWriteToken(): Promise<WriteTokenResult>;
}

export interface UserStateNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): unknown;
}

export interface UserStateEnv {
  USER_STATE: UserStateNamespace;
}

/** org:<orgId>:user:<userId> - never from tool input. */
export function userStateName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
  return tenantObjectName(ctx);
}

export function getUserState(
  env: UserStateEnv,
  ctx: Pick<TenantContext, "orgId" | "userId">,
): UserStateStub {
  const id = env.USER_STATE.idFromName(userStateName(ctx));
  return env.USER_STATE.get(id) as unknown as UserStateStub;
}

export type WriteLimitCheck = () => Promise<{
  isError: true;
  content: { type: "text"; text: string }[];
} | null>;

/**
 * The rate-limit check every write tool runs first. It counts in the user's
 * own object, so parallel calls cannot both slip past the limit.
 */
export function makeWriteLimitCheck(stub: UserStateStub): WriteLimitCheck {
  return async () => {
    const token = await stub.takeWriteToken();
    if (token.allowed) return null;
    const seconds = Math.ceil(token.retryAfterMs / 1000);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text:
            `Rate limit reached: at most 20 write calls per user per minute. ` +
            `Nothing was changed. Try again in ${seconds} second(s).`,
        },
      ],
    };
  };
}
