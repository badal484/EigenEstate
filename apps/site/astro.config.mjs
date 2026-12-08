import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  site: process.env.SITE_URL || "https://eigenestate.com",
  trailingSlash: "never",
  // Public website is English only; permanently redirect any /hi/* URL to its English equivalent.
  redirects: {
    "/hi": "/en",
    "/hi/about": "/en/about",
    "/hi/channel-partners": "/en/channel-partners",
    "/hi/contact": "/en/contact",
    "/hi/demo": "/en/demo",
    "/hi/developers": "/en/developers",
    "/hi/features": "/en/features",
    "/hi/pricing": "/en/pricing",
    "/hi/security": "/en/security",
    "/hi/legal/cookies": "/en/legal/cookies",
    "/hi/legal/grievance-officer": "/en/legal/grievance-officer",
    "/hi/legal/privacy": "/en/legal/privacy",
    "/hi/legal/terms": "/en/legal/terms",
  },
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
