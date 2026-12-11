import { tenantCompanyObjectName } from "../tenant";
import type { TakeSnapshot, UsageSnapshot } from "./usage";

/** The RPC surface of one company's CompanyUsage object. */
export interface CompanyUsageStub {
  take(month: string, cost: number, limit: number): Promise<TakeSnapshot>;
  refund(month: string, cost: number): Promise<void>;
  snapshot(month: string, limit: number): Promise<UsageSnapshot>;
}

export interface CompanyUsageNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): unknown;
}

export interface CompanyUsageEnv {
  COMPANY_USAGE: CompanyUsageNamespace;
}

/**
 * The company's own counter object, named org:<orgId> through the tenant
 * helper. Two companies can never share a name, so one company's usage never
 * counts against another's.
 */
export function getCompanyUsage(env: CompanyUsageEnv, orgId: string): CompanyUsageStub {
  const id = env.COMPANY_USAGE.idFromName(tenantCompanyObjectName({ orgId }));
  return env.COMPANY_USAGE.get(id) as unknown as CompanyUsageStub;
}
