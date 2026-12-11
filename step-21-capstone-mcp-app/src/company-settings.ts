import {
  getCompanySettings,
  updateCompanySettings,
  type CompanySettings,
  type CompanySettingsPatch,
  type DbConfig,
} from "./db/inventory";
import {
  clearSettingsCache,
  readSettingsCache,
  writeSettingsCache,
  type SettingsCache,
} from "./settings-cache";
import type { TenantContext } from "./tenant";

export interface CompanySettingsDeps {
  tenant: TenantContext;
  inventoryDb: DbConfig;
  settingsCache: SettingsCache;
}

export interface SettingsResult {
  settings: CompanySettings;
  source: "cache" | "database";
}

/**
 * Cache first, Neon second. The cache key is org:<orgId>:settings, so a
 * company only ever reads its own entry.
 */
export async function readSettings(deps: CompanySettingsDeps): Promise<SettingsResult> {
  const cached = await readSettingsCache(deps.settingsCache, deps.tenant);
  if (cached) {
    return {
      settings: {
        org_id: deps.tenant.orgId,
        currency: cached.currency,
        fiscal_year_start_month: cached.fiscal_year_start_month,
        low_stock_buffer_pct: cached.low_stock_buffer_pct,
        default_lead_time_days: cached.default_lead_time_days,
        reorder_rules: cached.reorder_rules,
        approver_roles: cached.approver_roles,
        updated_at: "",
      },
      source: "cache",
    };
  }

  const settings = await getCompanySettings(deps.inventoryDb);
  await writeSettingsCache(deps.settingsCache, deps.tenant, {
    currency: settings.currency,
    fiscal_year_start_month: settings.fiscal_year_start_month,
    low_stock_buffer_pct: settings.low_stock_buffer_pct,
    default_lead_time_days: settings.default_lead_time_days,
    reorder_rules: settings.reorder_rules,
    approver_roles: settings.approver_roles,
  });
  return { settings, source: "database" };
}

/** Writes to Neon, then clears this company's cache entry. */
export async function writeSettings(
  deps: CompanySettingsDeps,
  patch: CompanySettingsPatch,
): Promise<CompanySettings> {
  const settings = await updateCompanySettings(deps.inventoryDb, patch);
  await clearSettingsCache(deps.settingsCache, deps.tenant);
  return settings;
}
