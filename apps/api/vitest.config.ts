import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.int.test.ts"],
    env: { NODE_ENV: "test", DEV_CALLS_ANY_HOUR: "false" },
  },
});
