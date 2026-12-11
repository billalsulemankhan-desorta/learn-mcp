import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { CompanyUsageStub } from "../../src/billing/usage-client";

/**
 * The per-company usage counter, in the Workers runtime with the real Durable
 * Object binding. This is the proof the limit cannot be passed by parallel
 * calls: the object handles them one at a time.
 */
function usage(name: string): CompanyUsageStub {
  const id = env.COMPANY_USAGE.idFromName(name);
  return env.COMPANY_USAGE.get(id) as unknown as CompanyUsageStub;
}

describe("the company usage counter", () => {
  it("counts twenty simultaneous calls one at a time", async () => {
    const stub = usage(`org:concurrent-${crypto.randomUUID()}`);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => stub.take("2026-12", 1, 5)),
    );

    expect(results.filter((result) => result.accepted)).toHaveLength(5);
    expect((await stub.snapshot("2026-12", 5)).used).toBe(5);
  });

  it("keeps each company in its own object", async () => {
    const a = usage(`org:isolation-a-${crypto.randomUUID()}`);
    const b = usage(`org:isolation-b-${crypto.randomUUID()}`);

    await a.take("2026-12", 5, 5);

    expect((await a.snapshot("2026-12", 5)).remaining).toBe(0);
    expect((await b.snapshot("2026-12", 5)).remaining).toBe(5);
  });

  it("refunds a reservation that did not become work", async () => {
    const stub = usage(`org:refund-${crypto.randomUUID()}`);
    await stub.take("2026-12", 25, 50);
    await stub.refund("2026-12", 25);
    expect((await stub.snapshot("2026-12", 50)).used).toBe(0);
  });

  it("starts a new month from zero", async () => {
    const stub = usage(`org:month-${crypto.randomUUID()}`);
    await stub.take("2026-11", 40, 50);
    expect((await stub.snapshot("2026-12", 50)).used).toBe(0);
  });
});
