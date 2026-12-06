/**
 * Flags user-facing text written directly in JSX instead of going through i18n (t("key")).
 *
 * Caught:
 *   <p>Hello</p>
 *   <input placeholder="Search" />
 *   <button aria-label="Close" />
 *   <p>{"Hello"}</p>
 *
 * Allowed: whitespace, punctuation/number-only text (e.g. "·", "/", "%"), and
 * non-text attributes such as className, id, type, href.
 */

const TEXT_ATTRIBUTES = new Set([
  "alt",
  "aria-label",
  "aria-description",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "label",
  "placeholder",
  "title",
]);

/** Text counts as "words" if it contains any letter, in any script. */
const hasLetters = (value) => /\p{L}/u.test(value);

/** @type {import("eslint").Rule.RuleModule} */
export const noHardcodedUiText = {
  meta: {
    type: "problem",
    docs: { description: "Disallow user-facing text that does not go through i18n" },
    messages: {
      jsxText: 'Hard-coded text "{{text}}". Use t("...") from react-i18next instead.',
      attribute: 'Hard-coded text in "{{name}}". Use t("...") from react-i18next instead.',
    },
    schema: [],
  },
  create(context) {
    const report = (node, messageId, data) => context.report({ node, messageId, data });
    return {
      JSXText(node) {
        const text = node.value.trim();
        if (text && hasLetters(text)) report(node, "jsxText", { text: text.slice(0, 40) });
      },
      JSXExpressionContainer(node) {
        const expr = node.expression;
        const parentIsElement = node.parent && node.parent.type === "JSXElement";
        if (!parentIsElement) return;
        if (expr.type === "Literal" && typeof expr.value === "string" && hasLetters(expr.value)) {
          report(node, "jsxText", { text: expr.value.slice(0, 40) });
        }
        if (expr.type === "TemplateLiteral" && expr.quasis.some((q) => hasLetters(q.value.raw))) {
          report(node, "jsxText", { text: expr.quasis.map((q) => q.value.raw).join("…") });
        }
      },
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null;
        if (!name || !TEXT_ATTRIBUTES.has(name) || !node.value) return;
        const value =
          node.value.type === "Literal"
            ? node.value.value
            : node.value.type === "JSXExpressionContainer" &&
                node.value.expression.type === "Literal"
              ? node.value.expression.value
              : null;
        if (typeof value === "string" && hasLetters(value)) report(node, "attribute", { name });
      },
    };
  },
};

/** Disallows arbitrary hex colors (`[#...]`) and raw pixel classes (`[...px]`) in className. */
export const noArbitraryTokens = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow arbitrary hex colors and raw pixel classes in Tailwind className",
    },
    messages: {
      arbitrary: 'Avoid arbitrary Tailwind value "{{match}}". Use tokens from brand/tokens.json.',
    },
    schema: [],
  },
  create(context) {
    const check = (node, str) => {
      const m = str.match(/\[(?:#[0-9a-fA-F]{3,8}|[0-9]+px)\]/);
      if (m) context.report({ node, messageId: "arbitrary", data: { match: m[0] } });
    };
    return {
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null;
        if (name !== "className" || !node.value) return;
        if (node.value.type === "Literal" && typeof node.value.value === "string") {
          check(node.value, node.value.value);
        }
      },
    };
  },
};

export const eigenPlugin = {
  meta: { name: "eslint-plugin-eigen" },
  rules: {
    "no-hardcoded-ui-text": noHardcodedUiText,
    "no-arbitrary-tailwind-values": noArbitraryTokens,
  },
};
