import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Plugin, transformWithEsbuild } from "vite";

const SOURCE = fileURLToPath(new URL("./eigen-chat.ts", import.meta.url));
const LOCALES = fileURLToPath(new URL("../src/locales", import.meta.url));
export const WIDGET_PATH = "/widget/eigen-chat.js";

/** The widget.* texts of every language file (the widget carries nothing else). */
export function widgetTexts(dir = LOCALES): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const tree = JSON.parse(readFileSync(`${dir}/${file}`, "utf8")) as {
      widget?: Record<string, string>;
    };
    if (tree.widget) out[file.replace(/\.json$/, "")] = tree.widget;
  }
  return out;
}

/** Compiles the widget into one self-contained script (no imports, runs on any website). */
export async function buildWidget(minify: boolean): Promise<string> {
  const result = await transformWithEsbuild(readFileSync(SOURCE, "utf8"), SOURCE, {
    loader: "ts",
    format: "iife",
    target: "es2020",
    minify,
    legalComments: "none",
    define: { __EIGEN_WIDGET_TEXTS__: JSON.stringify(widgetTexts()) },
  });
  return result.code;
}

/**
 * Serves /widget/eigen-chat.js from the dev server and writes it into the build output.
 * Kept out of the React bundle on purpose: customer websites load only this small file.
 */
export function eigenWidget(): Plugin {
  return {
    name: "eigen-widget",
    configureServer(server) {
      server.middlewares.use(WIDGET_PATH, (_req, res, next) => {
        buildWidget(false)
          .then((code) => {
            res.setHeader("content-type", "text/javascript; charset=utf-8");
            res.setHeader("cache-control", "no-store");
            res.end(code);
          })
          .catch(next);
      });
    },
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: WIDGET_PATH.slice(1),
        source: await buildWidget(true),
      });
    },
  };
}
