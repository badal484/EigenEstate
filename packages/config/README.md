# @eigen/config

Shared settings used by every package:

- `tsconfig.base.json` / `tsconfig.react.json`: strict TypeScript
- `eslint`: flat ESLint config, including the `eigen/no-hardcoded-ui-text` rule that blocks
  user-facing text written directly in React components (use `t("key")` instead)
- `prettier.json`: formatting
