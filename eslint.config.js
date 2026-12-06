import { createEslintConfig } from "@eigen/config/eslint";

export default [
  { ignores: ["apps/site/.astro/**", "apps/site/public/widget/**"] },
  ...createEslintConfig({ reactDirs: ["apps/web/src", "packages/ui/src"] }),
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    rules: {
      "eigen/no-arbitrary-tailwind-values": "error",
    },
  },
  {
    files: ["packages/ui/src/**/*.{ts,tsx}"],
    rules: {
      "eigen/no-hardcoded-ui-text": "off",
      "eigen/no-arbitrary-tailwind-values": "error",
    },
  },
];
