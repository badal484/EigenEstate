import { createEslintConfig } from "@eigen/config/eslint";

export default [
  { ignores: ["apps/site/.astro/**", "apps/site/public/widget/**"] },
  ...createEslintConfig({ reactDirs: ["apps/web/src"] }),
];
