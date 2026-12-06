import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { eigenWidget } from "./widget/plugin.ts";

/**
 * Reads WEB_PORT and API_PROXY_TARGET for the dev server from the repository's .env.
 * Vite's own loadEnv()/envDir are NOT used on that file on purpose: it contains
 * NODE_ENV=development, which would make Vite build the development version of React.
 * The browser bundle gets no environment variables at all.
 */
function devServerSettings() {
  const file = new URL("../../.env", import.meta.url);
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const pick = (key: string) => process.env[key] ?? fromFile[key];
  return {
    port: Number(pick("WEB_PORT") || 5173),
    apiTarget: pick("API_PROXY_TARGET") || "http://localhost:4000",
  };
}

export default defineConfig(() => {
  const settings = devServerSettings();
  return {
    plugins: [react(), tailwindcss(), eigenWidget()],
    server: {
      port: settings.port,
      strictPort: true,
      proxy: { "/api": { target: settings.apiTarget, changeOrigin: false } },
    },
    build: {
      sourcemap: "hidden",
      rollupOptions: {
        output: {
          // Libraries change rarely: separate files stay cached between releases.
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (/[\\/](react|react-dom|react-router|scheduler)[\\/]/.test(id)) return "react";
            if (/[\\/](zod|@tanstack)[\\/]/.test(id)) return "data";
            if (/[\\/](i18next[^\\/]*|react-i18next)[\\/]/.test(id)) return "i18n";
            return "vendor";
          },
        },
      },
    },
  };
});
