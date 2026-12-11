import { fileURLToPath } from "node:url";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Hyperdrive needs *a* local Postgres connection string to start, even when no
// test opens a database connection. These are placeholders for the
// Workers-runtime project only: it tests the Worker, its bindings and the MCP
// surface. The real database tests run in the "node" project against your
// Neon branch. Never put a real connection string here.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgresql://placeholder:placeholder@127.0.0.1:5432/learn_mcp_test";
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE ??=
  "postgresql://placeholder:placeholder@127.0.0.1:5432/learn_mcp_test";

/**
 * Two projects, because this server has two kinds of test:
 *
 * - "workers": runs inside the Workers runtime (workerd) through Cloudflare's
 *   Vitest plugin, with the real bindings from wrangler.jsonc (D1, KV, the
 *   UserState Durable Object, queues). Use it for anything that depends on
 *   Worker-only APIs or binding behaviour.
 * - "node": the unit tests plus the integration tests that talk to a real
 *   Neon database with node-postgres over TCP, and read files from disk.
 *   Those are skipped unless .dev.vars has a connection string.
 *
 * Keeping the database tests in Node is deliberate: Workers reach Postgres
 * through Hyperdrive, so a raw TCP connection is not the deployed path.
 */
export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            // Everything runs locally: no request reaches your Cloudflare account.
            remoteBindings: false,
            // Test-only bindings. No real secret is used, and no request
            // leaves the machine: these are local Miniflare values.
            miniflare: {
              bindings: {
                BETTER_AUTH_SECRET: "workers-test-secret-32-characters!!",
                BETTER_AUTH_URL: "http://localhost:8787",
                REQUEST_STATE_SECRET: "workers-test-request-state-32-chars!",
              },
            },
          }),
        ],
        // Some CommonJS dependencies (xmldom and samlify through Better Auth's
        // SSO plugin, node-postgres through our database layer) use
        // extensionless internal requires, which the inlined Workers test
        // runner cannot resolve on Windows. The tests never exercise SAML or a
        // database connection, so point them at tiny stubs; the deployed Worker
        // uses the real packages.
        resolve: {
          alias: {
            "@xmldom/xmldom": fileURLToPath(new URL("./test/workers/stubs/xmldom.ts", import.meta.url)),
            samlify: fileURLToPath(new URL("./test/workers/stubs/samlify.ts", import.meta.url)),
            pg: fileURLToPath(new URL("./test/workers/stubs/pg.ts", import.meta.url)),
          },
        },
        test: {
          name: "workers",
          include: ["test/workers/**/*.test.ts"],
          // workerd starts once per test file and the first request compiles
          // the Worker (the widget bundles are large), so allow more than 5s.
          // On a slow machine the cold compile alone can pass 30s, so 90s
          // keeps a slow start from looking like a broken test.
          testTimeout: 90000,
          hookTimeout: 90000,
        },
      },
      {
        test: {
          name: "node",
          environment: "node",
          include: ["test/**/*.test.ts"],
          exclude: ["test/workers/**"],
          testTimeout: 120000,
          hookTimeout: 120000,
          // The isolation matrix writes to the same two companies; keep files serial.
          fileParallelism: false,
        },
      },
    ],
  },
});
