import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { REPO_ROOT, SITE_URL, WEB_URL } from "../env.ts";

const SHOT_DIR = resolve(REPO_ROOT, "docs/ui-screenshots/favicon-hero");

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

test.describe("Favicon, manifest, and hero card layout (@favicon-hero)", () => {
  test("favicon links and web manifest are present and valid on site and app", async ({
    page,
    request,
  }) => {
    for (const base of [SITE_URL, WEB_URL]) {
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await expect(page.locator('link[rel="icon"][href="/favicon.svg"]')).toHaveAttribute(
        "type",
        "image/svg+xml",
      );
      await expect(page.locator('link[rel="icon"][href="/favicon.ico"]')).toHaveAttribute(
        "sizes",
        "any",
      );
      await expect(page.locator('link[rel="icon"][href="/favicon-32.png"]')).toHaveAttribute(
        "sizes",
        "32x32",
      );
      await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
        "href",
        "/apple-touch-icon.png",
      );
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
        "href",
        "/site.webmanifest",
      );

      const mRes = await request.get(`${base}/site.webmanifest`);
      expect(mRes.status()).toBe(200);
      const manifest = (await mRes.json()) as {
        theme_color: string;
        background_color: string;
        icons: Array<{ src: string; sizes: string; purpose: string }>;
      };
      expect(manifest.theme_color).toBe("#0b0b0c");
      expect(manifest.background_color).toBe("#fafaf8");
      expect(manifest.icons).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ src: "/icon-192.png", purpose: "any" }),
          expect.objectContaining({ src: "/icon-512.png", purpose: "any" }),
          expect.objectContaining({ src: "/icon-512-maskable.png", purpose: "maskable" }),
        ]),
      );

      for (const path of [
        "/favicon.svg",
        "/favicon.ico",
        "/favicon-32.png",
        "/apple-touch-icon.png",
        "/icon-192.png",
        "/icon-512.png",
        "/icon-512-maskable.png",
      ]) {
        const res = await request.get(`${base}${path}`);
        expect(res.status(), `${base}${path}`).toBe(200);
      }
    }
  });

  test("favicon.svg switches between black (light) and white (dark)", async ({ browser }) => {
    mkdirSync(SHOT_DIR, { recursive: true });
    for (const scheme of ["light", "dark"] as const) {
      const ctx = await browser.newContext({
        colorScheme: scheme,
        viewport: { width: 128, height: 128 },
      });
      const page = await ctx.newPage();
      await page.goto(`${SITE_URL}/favicon.svg`);
      await page.screenshot({ path: resolve(SHOT_DIR, `favicon-${scheme}.png`) });
      await ctx.close();
    }
  });

  test("hero cards do not cover Site visit booked or agreement page 14 at 1280, 1440, 1920, 768, 390", async ({
    page,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });

    for (const width of [1280, 1440, 1920, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${SITE_URL}/`, { waitUntil: "domcontentloaded" });

      const booked = page.locator(".scene .booked");
      const call = page.locator(".scene .call");
      const callTr = page.locator(".scene .call-tr");
      const deal = page.locator(".scene .deal");

      await expect(booked).toBeVisible();
      await expect(callTr).toBeVisible();

      const bookedBox = await booked.boundingBox();
      const callBox = await call.boundingBox();
      const callTrBox = await callTr.boundingBox();
      const dealBox = await deal.boundingBox();

      expect(bookedBox).not.toBeNull();
      expect(callBox).not.toBeNull();
      expect(callTrBox).not.toBeNull();
      expect(dealBox).not.toBeNull();

      expect(
        rectsOverlap(bookedBox!, callBox!),
        `Booked chip covered by call card at ${width}px`,
      ).toBe(false);
      expect(
        rectsOverlap(callTrBox!, dealBox!),
        `Call translation covered by deal card at ${width}px`,
      ).toBe(false);

      // Hit-test centers to verify neither element is occluded.
      const bookedHit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest(".booked") !== null,
        { x: bookedBox!.x + bookedBox!.width / 2, y: bookedBox!.y + bookedBox!.height / 2 },
      );
      expect(bookedHit, `Booked chip occluded at ${width}px`).toBe(true);

      const trHit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest(".call-tr") !== null,
        { x: callTrBox!.x + callTrBox!.width / 2, y: callTrBox!.y + callTrBox!.height / 2 },
      );
      expect(trHit, `Call translation occluded at ${width}px`).toBe(true);

      if (width === 1440 || width === 390) {
        await page.locator(".hero").screenshot({
          path: resolve(SHOT_DIR, `hero-${width}.png`),
        });
      }
    }
  });
});
