import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

/**
 * The UserState Durable Object, tested in the Workers runtime with a real
 * object (Miniflare emulates Durable Objects locally). The object name is all
 * that separates two users, so these tests also prove that separation.
 */
function userState(name: string) {
  return env.USER_STATE.get(env.USER_STATE.idFromName(name));
}

describe("UserState Durable Object in the Workers runtime", () => {
  it("keeps one user's draft out of another user's object", async () => {
    const alice = userState("org:workers-a:user:alice");
    const bob = userState("org:workers-b:user:bob");

    await alice.addItem({ productId: 1, sku: "RICE-5KG", productName: "Basmati Rice 5kg", quantity: 2 });
    expect((await alice.view())?.items).toEqual([
      { productId: 1, sku: "RICE-5KG", productName: "Basmati Rice 5kg", quantity: 2 },
    ]);

    // Same class, different name: Bob's object has its own storage.
    expect(await bob.view()).toBeNull();
  });

  it("merges a repeated product instead of adding a second line", async () => {
    const stub = userState("org:workers-a:user:merger");
    await stub.addItem({ productId: 2, sku: "SUGAR-1KG", productName: "Sugar 1kg", quantity: 1 });
    const draft = await stub.addItem({ productId: 2, sku: "SUGAR-1KG", productName: "Sugar 1kg", quantity: 3 });
    expect(draft.items).toEqual([
      { productId: 2, sku: "SUGAR-1KG", productName: "Sugar 1kg", quantity: 4 },
    ]);
  });

  it("removes one line and leaves the others", async () => {
    const stub = userState("org:workers-a:user:remover");
    await stub.addItem({ productId: 1, sku: "A", productName: "A", quantity: 1 });
    await stub.addItem({ productId: 2, sku: "B", productName: "B", quantity: 2 });
    const after = await stub.removeItem(1);
    expect(after?.items.map((line) => line.productId)).toEqual([2]);
  });

  it("allows one draft submit at a time", async () => {
    const stub = userState("org:workers-a:user:submitter");
    await stub.addItem({ productId: 3, sku: "SALT-800G", productName: "Salt 800g", quantity: 1 });

    const first = await stub.beginSubmit();
    expect(first).not.toBeNull();
    // The first submit is still in flight, so a second one gets nothing.
    expect(await stub.beginSubmit()).toBeNull();

    await stub.endSubmit(false);
    expect(await stub.beginSubmit()).not.toBeNull();
    await stub.endSubmit(true);
    expect(await stub.view()).toBeNull();
  });

  it("counts writes exactly: 20 allowed in a minute, the 21st refused", async () => {
    const stub = userState("org:workers-a:user:limited");
    for (let i = 0; i < 20; i++) {
      expect((await stub.takeWriteToken()).allowed).toBe(true);
    }
    const refused = await stub.takeWriteToken();
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
  });
});
