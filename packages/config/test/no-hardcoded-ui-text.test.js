import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import tseslint from "typescript-eslint";
import { noHardcodedUiText } from "../eslint/no-hardcoded-ui-text.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("no-hardcoded-ui-text", noHardcodedUiText, {
  valid: [
    { code: 'const a = <p>{t("home.title")}</p>;' },
    { code: 'const a = <div className="p-4 text-sm" id="main" />;' },
    { code: "const a = <span> · </span>;" },
    { code: "const a = <span>{count}%</span>;" },
    { code: 'const a = <input placeholder={t("search")} />;' },
  ],
  invalid: [
    { code: "const a = <p>Hello there</p>;", errors: [{ messageId: "jsxText" }] },
    { code: "const a = <p>नमस्ते</p>;", errors: [{ messageId: "jsxText" }] },
    { code: 'const a = <p>{"Hello"}</p>;', errors: [{ messageId: "jsxText" }] },
    { code: 'const a = <input placeholder="Search" />;', errors: [{ messageId: "attribute" }] },
    { code: 'const a = <button aria-label="Close" />;', errors: [{ messageId: "attribute" }] },
  ],
});
