import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.int.test.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    env: { NODE_ENV: "test", DEV_CALLS_ANY_HOUR: "false" },
  },
});
