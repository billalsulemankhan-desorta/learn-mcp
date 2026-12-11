import { describe, expect, it } from "vitest";
import { takeToken, WRITE_LIMIT, WRITE_WINDOW_MS } from "../../src/durable/rate-limit";

describe("per-user write rate limit", () => {
  it("allows exactly 20 calls in a minute, then refuses", () => {
    let timestamps: number[] = [];
    const start = 1_000_000;
    for (let i = 0; i < WRITE_LIMIT; i++) {
      const result = takeToken(timestamps, start + i);
      expect(result.allowed).toBe(true);
      timestamps = result.timestamps;
    }
    const blocked = takeToken(timestamps, start + WRITE_LIMIT);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
    expect(blocked.retryAfterMs).toBeLessThanOrEqual(WRITE_WINDOW_MS);
  });

  it("refills as old calls leave the window", () => {
    const now = 2_000_000;
    const timestamps = Array.from({ length: WRITE_LIMIT }, (_, i) => now - 1000 + i);
    const blocked = takeToken(timestamps, now);
    expect(blocked.allowed).toBe(false);

    const later = takeToken(blocked.timestamps, now + WRITE_WINDOW_MS);
    expect(later.allowed).toBe(true);
  });

  it("holds under truly simultaneous calls (serialized like a Durable Object)", async () => {
    // A Durable Object serializes calls: each one reads the latest count and
    // writes it back before the next runs. This chain models that exactly.
    let stored: number[] = [];
    let chain: Promise<unknown> = Promise.resolve();
    const call = () => {
      const run = chain.then(() => {
        const result = takeToken(stored, 5_000_000);
        stored = result.timestamps;
        return result;
      });
      chain = run.then(() => undefined);
      return run;
    };

    const results = await Promise.all(Array.from({ length: 25 }, () => call()));
    expect(results.filter((result) => result.allowed)).toHaveLength(WRITE_LIMIT);
    expect(results.filter((result) => !result.allowed)).toHaveLength(25 - WRITE_LIMIT);
  });
});
