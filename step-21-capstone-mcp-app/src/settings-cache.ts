import { tenantKey, type TenantContext } from "./tenant";

/** Minimal KV surface used by the settings cache (Workers KV in production). */
export interface SettingsCache {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface CachedSettings {
  currency: string;
  fiscal_year_start_month: number;
  low_stock_buffer_pct: number;
  default_lead_time_days: number;
  reorder_rules: string;
  approver_roles: string;
}

const CACHE_TTL_SECONDS = 60 * 60;

/** org:<orgId>:settings - two companies can never share an entry. */
export function settingsCacheKey(ctx: Pick<TenantContext, "orgId">): string {
  // The name is built by the tenant helper, never by hand: one place decides
  // the prefix every KV key and Durable Object name shares.
  return tenantKey(ctx, "settings");
}

export async function readSettingsCache(
  cache: SettingsCache,
  ctx: Pick<TenantContext, "orgId">,
): Promise<CachedSettings | null> {
  const raw = await cache.get(settingsCacheKey(ctx));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedSettings>;
    if (
      typeof parsed.currency !== "string" ||
      typeof parsed.fiscal_year_start_month !== "number" ||
      typeof parsed.low_stock_buffer_pct !== "number" ||
      typeof parsed.default_lead_time_days !== "number" ||
      typeof parsed.reorder_rules !== "string" ||
      typeof parsed.approver_roles !== "string"
    ) {
      return null;
    }
    return {
      currency: parsed.currency,
      fiscal_year_start_month: parsed.fiscal_year_start_month,
      low_stock_buffer_pct: parsed.low_stock_buffer_pct,
      default_lead_time_days: parsed.default_lead_time_days,
      reorder_rules: parsed.reorder_rules,
      approver_roles: parsed.approver_roles,
    };
  } catch {
    return null;
  }
}

export async function writeSettingsCache(
  cache: SettingsCache,
  ctx: Pick<TenantContext, "orgId">,
  settings: CachedSettings,
): Promise<void> {
  await cache.put(settingsCacheKey(ctx), JSON.stringify(settings), {
    expirationTtl: CACHE_TTL_SECONDS,
  });
}

/** Called after an update so the next read comes from Neon. */
export async function clearSettingsCache(
  cache: SettingsCache,
  ctx: Pick<TenantContext, "orgId">,
): Promise<void> {
  await cache.delete(settingsCacheKey(ctx));
}
