import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { REPO_ROOT, SITE_URL, WEB_URL } from "../env.ts";

const SHOT_DIR = resolve(REPO_ROOT, "docs/ui-screenshots/loaders");

test.describe("Brand loading animations (@loaders)", () => {
  test("boot loader stays hidden on fast load and appears after 0.3 s on slow network", async ({
    page,
  }) => {
    // 1. Fast load: boot loader is removed before 0.3 s.
    await page.goto(`${WEB_URL}/login`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#ee-boot-loader")).toHaveCount(0);

    // 2. Slow network: delay main JS bundle so boot loader appears after 0.3 s.
    await page.route(/(\/src\/main\.tsx|\/assets\/index-.*\.js)/, async (route) => {
      await new Promise((r) => setTimeout(r, 1400));
      await route.continue();
    });

    await page.goto(`${WEB_URL}/login`, { waitUntil: "commit" });
    const loader = page.locator("#ee-boot-loader");
    await expect(loader).toHaveAttribute("role", "status");

    // Immediately after commit (< 0.3 s), delay wrapper is invisible (opacity 0).
    const initialOpacity = await page
      .locator("#ee-boot-loader .ee-boot-delay")
      .evaluate((el) => Number(getComputedStyle(el).opacity));
    expect(initialOpacity).toBeLessThan(0.2);

    // After 0.6 s (> 0.3 s), loader is visible with role="status" and workspace text.
    await page.waitForTimeout(600);
    const visibleOpacity = await page
      .locator("#ee-boot-loader .ee-boot-delay")
      .evaluate((el) => Number(getComputedStyle(el).opacity));
    expect(visibleOpacity).toBeGreaterThan(0.8);
    await expect(loader).toContainText("Loading your workspace");
  });

  test("light theme renders black logo and dark theme renders white logo (pixel check + screenshots)", async ({
    browser,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });

    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
      });
      await context.addInitScript((t) => {
        localStorage.setItem("eigen.theme", t);
      }, theme);
      const page = await context.newPage();

      await page.route(/(\/src\/main\.tsx|\/assets\/index-.*\.js)/, async (route) => {
        await new Promise((r) => setTimeout(r, 2000));
        await route.continue();
      });

      await page.goto(`${WEB_URL}/login`, { waitUntil: "commit" });
      await page.waitForTimeout(850);

      // Verify computed color on the mark matches #0b0b0c (light) or #f4f4f2 (dark).
      const color = await page
        .locator("#ee-boot-loader .ee-boot-mark")
        .evaluate((el) => getComputedStyle(el).color);
      if (theme === "light") {
        expect(color).toBe("rgb(11, 11, 12)");
      } else {
        expect(color).toBe("rgb(244, 244, 242)");
      }

      await page.screenshot({ path: resolve(SHOT_DIR, `app-loader-${theme}.png`) });
      await context.close();
    }
  });

  test("website header intro plays once per session and respects reduced motion", async ({
    browser,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });

    // Normal motion: plays on first visit, not on reload.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`${SITE_URL}/`, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#ee-hdr-logo")).toHaveClass(/ee-play/);
    const stored = await page.evaluate(() => sessionStorage.getItem("eigen.hdrIntro"));
    expect(stored).toBe("1");
    await page.waitForTimeout(900);
    await page.screenshot({ path: resolve(SHOT_DIR, "site-header-desktop.png") });

    // Second navigation in same session: static (no ee-play).
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#ee-hdr-logo")).not.toHaveClass(/ee-play/);
    await ctx.close();

    // Reduced motion: animations are disabled (static mark).
    const reducedCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      reducedMotion: "reduce",
    });
    const rPage = await reducedCtx.newPage();
    await rPage.goto(`${SITE_URL}/`, { waitUntil: "domcontentloaded" });
    const anim = await rPage
      .locator("#ee-hdr-logo .ee-low")
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(anim).toBe("none");

    await rPage.route(/(\/src\/main\.tsx|\/assets\/index-.*\.js)/, async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await rPage.goto(`${WEB_URL}/login`, { waitUntil: "commit" });
    await rPage.waitForTimeout(600);
    const bootAnim = await rPage
      .locator("#ee-boot-loader .ee-boot-low")
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(bootAnim).toBe("none");
    await reducedCtx.close();
  });
});
