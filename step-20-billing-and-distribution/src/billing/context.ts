import type { DbConfig } from "../db/queries";
import type { TenantContext } from "../tenant";
import type { PlanId } from "./plans";
import type { PlanStore } from "./store";
import type { StripeClient } from "./stripe";
import type { CompanyUsageStub } from "./usage-client";

/**
 * Everything billing needs for one request, built once in src/index.ts from
 * the verified tenant context and the bindings. Tools receive this instead of
 * reading secrets or Durable Objects themselves.
 *
 * `db` is the shared billing database, not the tenant's business database:
 * a subscription belongs to the company as a customer, so it has one row even
 * when the company's sales data lives in a dedicated enterprise database. The
 * row still carries org_id and is still protected by row-level security.
 */
export interface BillingContext {
  tenant: TenantContext;
  db: DbConfig;
  store: PlanStore;
  usage: CompanyUsageStub;
  stripe?: StripeClient;
  prices: Partial<Record<PlanId, string>>;
  /** Public URL of this deployment, used for Checkout return pages. */
  baseUrl: string;
  /** False for a ChatGPT listing, where upgrade links are not allowed. */
  upgradeLinks: boolean;
  /** Injectable clock, so tests and limit messages are deterministic. */
  now?: () => Date;
}
