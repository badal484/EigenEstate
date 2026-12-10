import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BrandLoader, HeaderLogoIntro } from "../src/index";

describe("@eigen/ui BrandLoader & HeaderLogoIntro", () => {
  it("exports BrandLoader and HeaderLogoIntro components", () => {
    expect(typeof BrandLoader).toBe("function");
    expect(typeof HeaderLogoIntro).toBe("function");
  });

  it("includes exact timing, glow, and reduced-motion rules in loaders.css", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/loaders.css"), "utf8");
    expect(css).toContain("ee-sweep-loop 2.4s");
    expect(css).toContain("ee-halo 2.4s");
    expect(css).toContain("ee-appear 0.2s ease-out 0.3s forwards");
    expect(css).toContain("ee-sweep-in 0.5s");
    expect(css).toContain("ee-word-in 0.5s");
    expect(css).toContain("rgba(253, 186, 116, 0.55)");
    expect(css).toContain("rgba(251, 146, 60, 0.28)");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("prefers-color-scheme: dark");
  });
});
