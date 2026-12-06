import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  site: process.env.SITE_URL || "https://eigenestate.in",
  trailingSlash: "never",
  // The home page is English only (owner's choice); the other pages keep their Hindi versions.
  redirects: { "/hi": "/en" },
  build: {
    format: "directory",
  },
  vite: {
    plugins: [tailwindcss()],
    server: {
      proxy: {
        "/api": {
          target: process.env.API_PROXY_TARGET || "http://localhost:4000",
          changeOrigin: false,
        },
      },
    },
  },
});
