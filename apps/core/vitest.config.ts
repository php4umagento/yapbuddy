import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Shared local Postgres: pair-claim burn and bootstrap ALTER TABLE race parallel files.
    fileParallelism: false,
    setupFiles: ["./src/test/noPaidProviders.setup.ts"],
    // Shared local Postgres: wipe harness leftovers even if a suite's afterAll timed out.
    globalTeardown: "./src/test/purgeE2e.teardown.ts",
  },
});
