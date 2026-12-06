import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formatIndianWordsHint } from "../src/FormControls";

describe("@eigen/ui tokens and helpers", () => {
  it("generates tokens.css with light and dark themes and type classes", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/tokens.css"), "utf8");
    expect(css).toContain(":root {");
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain("--surface-0: #fafaf8;");
    expect(css).toContain("--brand-marigold: #c2410c;");
    expect(css).toContain(".display-xl {");
    expect(css).toContain(".data {");
  });

  it("formats Indian rupee hints in lakh and crore", () => {
    expect(formatIndianWordsHint(80_00_000)).toBe("₹80 lakh");
    expect(formatIndianWordsHint(1_25_00_000)).toBe("₹1.25 crore");
    expect(formatIndianWordsHint(25_000)).toBe("₹25,000");
  });
});
