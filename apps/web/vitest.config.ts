import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: { __WEBSITE_URL__: JSON.stringify("https://eigenestate.com") },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts", "widget/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"],
  },
});
