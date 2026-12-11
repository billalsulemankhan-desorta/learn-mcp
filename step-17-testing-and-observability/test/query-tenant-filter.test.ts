import { describe, expect, it } from "vitest";
import { TENANT_SCOPED_SQL } from "../src/db/queries.js";
import { EVENT_TENANT_SCOPED_SQL } from "../src/events/outbox.js";

const ALL_TENANT_SCOPED_SQL = [...TENANT_SCOPED_SQL, ...EVENT_TENANT_SCOPED_SQL];

/**
 * Row-level security hides a missing org filter at runtime, so the data matrix
 * can never catch it: company A's query without a WHERE org_id still returns
 * only A's rows. This check reads the SQL itself instead.
 */
describe("tenant-scoped SQL", () => {
  it("has an org_id filter in every business query", () => {
    // The filter must compare org_id with a parameter ($n), not merely mention
    // org_id in a join: `oi.org_id = o.org_id` is not a tenant filter.
    const missing = ALL_TENANT_SCOPED_SQL.filter((query) => !/\borg_id\s*=\s*\$\d+/i.test(query.sql)).map(
      (query) => query.name,
    );
    expect(missing).toEqual([]);
  });

  it("never hard-codes a company id in a business query", () => {
    // The company always arrives as a parameter ($1), never as a literal.
    const hardCoded = ALL_TENANT_SCOPED_SQL.filter((query) =>
      /org_id\s*=\s*'[^']*'/i.test(query.sql),
    ).map((query) => query.name);
    expect(hardCoded).toEqual([]);
  });

  it("has queries to check at all", () => {
    expect(ALL_TENANT_SCOPED_SQL.length).toBeGreaterThan(0);
  });
});

