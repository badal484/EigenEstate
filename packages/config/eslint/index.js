import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { eigenPlugin } from "./no-hardcoded-ui-text.js";

/**
 * Shared ESLint flat config for the whole monorepo.
 * @param {{ reactDirs?: string[] }} options folders that contain React code
 */
export function createEslintConfig({ reactDirs = [] } = {}) {
  const reactFiles = reactDirs.map((dir) => `${dir}/**/*.{ts,tsx}`);
  return tseslint.config(
    {
      ignores: [
        "**/node_modules/**",
        "**/dist/**",
        "**/coverage/**",
        "**/generated/**",
        "apps/voice-agent/**",
      ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      languageOptions: { globals: { ...globals.node } },
      rules: {
        "@typescript-eslint/no-unused-vars": [
          "error",
          { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
        ],
        "@typescript-eslint/consistent-type-imports": "error",
        "no-console": "error",
        eqeqeq: ["error", "always"],
      },
    },
    ...(reactFiles.length
      ? [
          {
            files: reactFiles,
            languageOptions: { globals: { ...globals.browser } },
            plugins: { "react-hooks": reactHooks, eigen: eigenPlugin },
            rules: {
              ...reactHooks.configs.recommended.rules,
              "eigen/no-hardcoded-ui-text": "error",
            },
          },
          {
            // Tests may use literal text to assert what the user sees.
            files: reactDirs.map((dir) => `${dir}/**/*.test.{ts,tsx}`),
            rules: { "eigen/no-hardcoded-ui-text": "off" },
          },
        ]
      : []),
    {
      files: ["**/*.test.ts", "**/*.test.tsx", "**/test/**", "**/scripts/**", "**/seed*.ts"],
      rules: { "no-console": "off" },
    },
    prettier,
  );
}
