// @vitest-environment node
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LOCALE_CODES } from "@eigen/shared";
import { checkTranslations } from "../../scripts/i18n-check.ts";
import { resources } from "./index.ts";

const dir = fileURLToPath(new URL("../locales", import.meta.url));

describe("translations", () => {
  it("every supported language has a file with exactly the English keys", () => {
    expect(checkTranslations(dir).problems).toEqual([]);
    expect(Object.keys(resources).sort()).toEqual([...LOCALE_CODES].sort());
  });

  it("Hindi is fully translated; others are listed as untranslated", () => {
    const { untranslated } = checkTranslations(dir);
    expect(untranslated.hi).toEqual([]);
    expect(untranslated.ta!.length).toBeGreaterThan(0);
  });
});
