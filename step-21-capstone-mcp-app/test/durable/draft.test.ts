import { describe, expect, it } from "vitest";
import {
  draftProblems,
  MAX_DRAFT_QUANTITY,
  mergeDraftItem,
  type Draft,
} from "../../src/durable/draft";
import {
  makeWriteLimitCheck,
  userStateName,
  type UserStateStub,
} from "../../src/durable/user-state-client";

describe("purchase-order draft state", () => {
  it("merges the same product instead of adding a duplicate line", () => {
    const items = mergeDraftItem(
      [{ productId: 1, sku: "RICE-5KG", productName: "Rice", quantity: 2 }],
      { productId: 1, sku: "RICE-5KG", productName: "Rice", quantity: 3 },
    );
    expect(items).toEqual([{ productId: 1, sku: "RICE-5KG", productName: "Rice", quantity: 5 }]);
  });

  it("keeps two different products apart", () => {
    const items = mergeDraftItem(
      [{ productId: 1, sku: "A", productName: "A", quantity: 1 }],
      { productId: 2, sku: "B", productName: "B", quantity: 1 },
    );
    expect(items).toHaveLength(2);
  });

  it("caps the quantity", () => {
    const items = mergeDraftItem(
      [{ productId: 1, sku: "A", productName: "A", quantity: MAX_DRAFT_QUANTITY }],
      { productId: 1, sku: "A", productName: "A", quantity: 10 },
    );
    expect(items[0].quantity).toBe(MAX_DRAFT_QUANTITY);
  });

  it("lists what is missing before submitting", () => {
    expect(draftProblems(null)).toContain("The draft is empty.");
    const draft: Draft = { items: [], updatedAt: 0, submitting: false };
    expect(draftProblems(draft)).toEqual([
      "supplierId is missing (pick the supplier).",
      "Add at least one product.",
    ]);
    expect(
      draftProblems({
        items: [{ productId: 1, sku: "A", productName: "A", quantity: 1 }],
        supplierId: 3,
        updatedAt: 0,
        submitting: false,
      }),
    ).toEqual([]);
  });
});

describe("Durable Object naming", () => {
  it("never shares an object between companies, even for the same user id", () => {
    const inA = userStateName({ orgId: "org-a", userId: "user-1" });
    const inB = userStateName({ orgId: "org-b", userId: "user-1" });
    expect(inA).toBe("org:org-a:user:user-1");
    expect(inA).not.toBe(inB);
  });

  it("gives two users in one company different objects", () => {
    expect(userStateName({ orgId: "org-a", userId: "user-1" })).not.toBe(
      userStateName({ orgId: "org-a", userId: "user-2" }),
    );
  });
});

describe("write limit check", () => {
  function stub(token: { allowed: boolean; remaining: number; retryAfterMs: number }): UserStateStub {
    return {
      takeWriteToken: async () => token,
    } as unknown as UserStateStub;
  }

  it("returns nothing when a token is available", async () => {
    const check = makeWriteLimitCheck(stub({ allowed: true, remaining: 3, retryAfterMs: 0 }));
    expect(await check()).toBeNull();
  });

  it("returns a clear, recoverable error when the limit is reached", async () => {
    const check = makeWriteLimitCheck(stub({ allowed: false, remaining: 0, retryAfterMs: 12_000 }));
    const result = await check();
    expect(result?.isError).toBe(true);
    expect(result?.content[0].text).toMatch(/rate limit/i);
    expect(result?.content[0].text).toMatch(/12 second/);
  });
});
