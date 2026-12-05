import { defineConfig } from "tsup";

// Bundles the API and the workspace packages it uses into dist/server.js.
export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: [/^@eigen\//],
  // Image libraries used by @eigen/documents load native or WebAssembly files: never bundled.
  external: ["@napi-rs/canvas", "sharp", "heic-convert"],
  // Some bundled CommonJS packages (e.g. pino) call require(); provide it in the ES module.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
