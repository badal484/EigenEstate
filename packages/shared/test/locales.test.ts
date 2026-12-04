import { describe, expect, it } from "vitest";
import { LOCALE_CODES, parseAcceptLanguage, resolveLocale } from "../src/locales.ts";

describe("locales", () => {
  it("lists the 11 launch languages", () => {
    expect(LOCALE_CODES).toEqual([
      "en",
      "hi",
      "mr",
      "gu",
      "ta",
      "te",
      "kn",
      "bn",
      "ml",
      "pa",
      "or",
    ]);
  });

  it("parses Accept-Language by quality and drops unsupported languages", () => {
    expect(parseAcceptLanguage("fr-FR,hi-IN;q=0.8,en;q=0.9,ta;q=0")).toEqual(["en", "hi"]);
    expect(parseAcceptLanguage("")).toEqual([]);
    expect(parseAcceptLanguage("garbage;;;")).toEqual([]);
  });

  it("prefers user locale, then header, then organization default, then English", () => {
    expect(resolveLocale({ userLocale: "mr", acceptLanguage: "hi" })).toBe("mr");
    expect(resolveLocale({ acceptLanguage: "hi-IN,en;q=0.5" })).toBe("hi");
    expect(resolveLocale({ acceptLanguage: "fr", orgDefaultLocale: "gu" })).toBe("gu");
    expect(resolveLocale({})).toBe("en");
  });
});
