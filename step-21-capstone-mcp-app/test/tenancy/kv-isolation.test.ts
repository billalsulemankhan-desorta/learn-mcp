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
  requestId: "req-a",
};

const ctxB: TenantContext = { ...ctxA, orgId: "org-b", userId: "user-b" };

const defaults = {
  currency: "PKR",
  fiscal_year_start_month: 7,
  low_stock_buffer_pct: 0,
  default_lead_time_days: 7,
  reorder_rules: "",
  approver_roles: "manager",
};

describe("settings cache keys", () => {
  it("are company-scoped, so two companies never share an entry", () => {
    expect(settingsCacheKey(ctxA)).toBe("org:org-a:settings");
    expect(settingsCacheKey(ctxA)).not.toBe(settingsCacheKey(ctxB));
  });

  it("never returns another company's cached settings", async () => {
    const cache = memoryCache();
    await writeSettingsCache(cache, ctxB, { ...defaults, currency: "USD" });

    expect(await readSettingsCache(cache, ctxA)).toBeNull();
    expect(await readSettingsCache(cache, ctxB)).toMatchObject({ currency: "USD" });
  });

  it("clears only the company's own entry", async () => {
    const cache = memoryCache();
    await writeSettingsCache(cache, ctxA, { ...defaults, currency: "PKR" });
    await writeSettingsCache(cache, ctxB, { ...defaults, currency: "USD" });

    await clearSettingsCache(cache, ctxA);

    expect(await readSettingsCache(cache, ctxA)).toBeNull();
    expect(await readSettingsCache(cache, ctxB)).toMatchObject({ currency: "USD" });
  });

  it("refuses a poisoned cache entry with the wrong shape", async () => {
    const cache = memoryCache();
    await cache.put(settingsCacheKey(ctxA), JSON.stringify({ currency: 5 }));
    expect(await readSettingsCache(cache, ctxA)).toBeNull();
  });
});
