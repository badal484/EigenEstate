import { defineConfig } from "vitest/config";

// Integration tests use the real test database (TEST_DATABASE_URL), one file at a time.
export default defineConfig({
  test: {
    include: ["test/**/*.int.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: { NODE_ENV: "test", DEV_CALLS_ANY_HOUR: "false" },
  },
});
