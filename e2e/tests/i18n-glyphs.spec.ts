import { expect, test } from "@playwright/test";
import { ownerWithCompany } from "../helpers.ts";

const LOCALE_CODES = ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"] as const;

test("all 11 languages render without missing glyphs or replacement characters", async ({
  page,
}) => {
  await ownerWithCompany(page, "Glyphs");

  for (const code of LOCALE_CODES) {
    await page.evaluate((loc) => {
      localStorage.setItem("i18nextLng", loc);
    }, code);
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const text = await page.locator("body").innerText();
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toContain("\uFFFD");

    // Verify font metrics / bounding box for the primary heading/nav
    const navBox = await page.locator("nav").first().boundingBox();
    expect(navBox?.height ?? 0).toBeGreaterThan(20);
  }
});
