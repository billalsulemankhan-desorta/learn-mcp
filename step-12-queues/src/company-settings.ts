import {
  getCompanySettings,
  updateCompanySettings,
  type CompanySettings,
  type CompanySettingsPatch,
  type DbConfig,
} from "./db/queries";
import {
  clearSettingsCache,
  readSettingsCache,
  writeSettingsCache,
  type SettingsCache,
} from "./settings-cache";
import type { TenantContext } from "./tenant";

export interface CompanySettingsDeps {
  tenant: TenantContext;
  salesDb: DbConfig;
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
        sales_threshold: cached.sales_threshold,
        sales_target: cached.sales_target,
        product_terms: cached.product_terms,
        signoff_steps: cached.signoff_steps,
        updated_at: "",
      },
      source: "cache",
    };
  }

  const settings = await getCompanySettings(deps.salesDb);
  await writeSettingsCache(deps.settingsCache, deps.tenant, {
    currency: settings.currency,
    fiscal_year_start_month: settings.fiscal_year_start_month,
    sales_threshold: settings.sales_threshold,
    sales_target: settings.sales_target,
    product_terms: settings.product_terms,
    signoff_steps: settings.signoff_steps,
  });
  return { settings, source: "database" };
}

/** Writes to Neon, then clears this company's cache entry. */
export async function writeSettings(
  deps: CompanySettingsDeps,
  patch: CompanySettingsPatch,
): Promise<CompanySettings> {
  const settings = await updateCompanySettings(deps.salesDb, patch);
  await clearSettingsCache(deps.settingsCache, deps.tenant);
  return settings;
}
