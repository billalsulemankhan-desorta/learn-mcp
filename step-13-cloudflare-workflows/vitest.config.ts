import { defineConfig } from "vitest/config";

// Node, not the Workers runtime: the tools and integration tests use
// node-postgres over TCP, which Workers only allows through Hyperdrive.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 120000,
    hookTimeout: 120000,
    // The isolation matrix writes to the same two companies; keep files serial.
    fileParallelism: false,
  },
});
