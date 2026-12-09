import { describe, expect, it } from "vitest";
import type { TenantContext } from "../../src/tenant";
import {
  clearSettingsCache,
  readSettingsCache,
  settingsCacheKey,
  writeSettingsCache,
  type SettingsCache,
} from "../../src/settings-cache";

function memoryCache(): SettingsCache & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    async get(key) {
      return entries.get(key) ?? null;
    },
    async put(key, value) {
      entries.set(key, value);
    },
    async delete(key) {
      entries.delete(key);
    },
  };
}

const ctxA: TenantContext = {
  orgId: "org-a",
  userId: "user-a",
  role: "admin",
  tier: "shared",
  databaseBinding: "HYPERDRIVE",
  requestId: "req-a",
};

const ctxB: TenantContext = { ...ctxA, orgId: "org-b", userId: "user-b" };

const defaults = {
  sales_target: "0.00",
  product_terms: "",
  signoff_steps: "",
};

describe("settings cache keys", () => {
  it("are company-scoped, so two companies never share an entry", () => {
    expect(settingsCacheKey(ctxA)).toBe("org:org-a:settings");
    expect(settingsCacheKey(ctxA)).not.toBe(settingsCacheKey(ctxB));
  });

  it("never returns another company's cached settings", async () => {
    const cache = memoryCache();
    await writeSettingsCache(cache, ctxB, {
      currency: "USD",
      fiscal_year_start_month: 1,
      sales_threshold: "999.00",
      ...defaults,
    });

    expect(await readSettingsCache(cache, ctxA)).toBeNull();
    expect(await readSettingsCache(cache, ctxB)).toMatchObject({ currency: "USD" });
  });

  it("clears only the company's own entry", async () => {
    const cache = memoryCache();
    await writeSettingsCache(cache, ctxA, {
      currency: "PKR",
      fiscal_year_start_month: 7,
      sales_threshold: "0.00",
      ...defaults,
    });
    await writeSettingsCache(cache, ctxB, {
      currency: "USD",
      fiscal_year_start_month: 1,
      sales_threshold: "5.00",
      ...defaults,
    });

    await clearSettingsCache(cache, ctxA);

    expect(await readSettingsCache(cache, ctxA)).toBeNull();
    expect(await readSettingsCache(cache, ctxB)).toMatchObject({ currency: "USD" });
  });
});
