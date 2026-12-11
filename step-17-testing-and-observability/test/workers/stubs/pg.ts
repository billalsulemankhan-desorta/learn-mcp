/**
 * Test-only stand-in for `pg` (node-postgres).
 *
 * The Workers-runtime tests never open a database connection: the real
 * Postgres tests run in the "node" project, where node-postgres loads natively.
 * Inlining node-postgres into the Workers test runner fails on its CommonJS
 * extensionless requires on Windows, so this stub satisfies the import.
 * A connection attempt fails loudly instead of silently doing nothing.
 */
export class Client {
  constructor(_options: unknown) {}
  on(): void {}
  async connect(): Promise<never> {
    throw new Error("No database connection in Workers-runtime tests. Use the node project.");
  }
  async query(): Promise<never> {
    throw new Error("No database connection in Workers-runtime tests. Use the node project.");
  }
  async end(): Promise<void> {}
}

export default { Client };
