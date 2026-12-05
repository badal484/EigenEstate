import { defineConfig } from "tsup";

// Bundles the worker and the workspace packages it uses into dist/main.js.
export default defineConfig({
  entry: ["src/main.ts"],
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
