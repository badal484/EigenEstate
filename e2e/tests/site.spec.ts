import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { createDb } from "../../packages/db/src/index.ts";
import { expect, test } from "@playwright/test";
import { REPO_ROOT, SITE_URL, TEST_DATABASE_URL } from "../env.ts";

const PLATFORM_ORG_ID = "0a6b1c3e-0000-4000-8000-00000000e001";

const PAGE_SLUGS = [
  "",
  "channel-partners",
  "developers",
  "features",
  "pricing",
  "demo",
  "security",
  "about",
  "contact",
  "legal/privacy",
  "legal/terms",
  "legal/grievance-officer",
  "legal/cookies",
];

test.describe("Public marketing website (@site)", () => {
  test.beforeAll(() => {
    const seedEnv = {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: TEST_DATABASE_URL,
      ADVISOR_MODEL_PROVIDER: "fake",
      EMBEDDING_PROVIDER: "fake",
    };
    execFileSync("pnpm", ["--filter", "@eigen/db", "seed"], { cwd: REPO_ROOT, env: seedEnv });
    execFileSync("pnpm", ["--filter", "@eigen/agent", "seed"], { cwd: REPO_ROOT, env: seedEnv });
  });

  test("all pages load in English and Hindi with no broken internal links", async ({
    page,
    request,
  }) => {
    const discoveredLinks = new Set<string>();

    for (const locale of ["en", "hi"] as const) {
      for (const slug of PAGE_SLUGS) {
        // The home page is English only (owner's choice); /hi redirects to /en.
        if (locale === "hi" && slug === "") continue;
        const path = slug ? `/${locale}/${slug}` : `/${locale}`;
        const res = await page.goto(`${SITE_URL}${path}`);
        expect(res?.status(), `GET ${path}`).toBe(200);
        await expect(page.locator("h1").first()).toBeVisible();

        const hrefs = await page
          .locator("a[href]")
          .evaluateAll((els) => els.map((e) => e.getAttribute("href") || ""));
        for (const href of hrefs) {
          if (href.startsWith("/") && !href.startsWith("//")) {
            discoveredLinks.add(href.split("#")[0] ?? href);
          }
        }
      }
    }

    for (const link of discoveredLinks) {
      const resp = await request.get(`${SITE_URL}${link}`);
      expect(resp.status(), `Internal link ${link}`).toBe(200);
    }
  });

  test("root and /hi go to the English home page; the language link works", async ({
    browser,
    page,
  }) => {
    await page.goto(`${SITE_URL}/`);
    await expect(page).toHaveURL(/\/en\/?$/);

    // The home page is English only, whatever the browser language.
    const hiContext = await browser.newContext({ locale: "hi-IN" });
    const hiPage = await hiContext.newPage();
    await hiPage.goto(`${SITE_URL}/`);
    await expect(hiPage).toHaveURL(/\/en\/?$/);
    await hiPage.goto(`${SITE_URL}/hi`);
    await expect(hiPage).toHaveURL(/\/en\/?$/);
    await hiContext.close();

    // The language link on an inner page
    await page.goto(`${SITE_URL}/en/pricing`);
    await page.getByTestId("switch-lang-hi").click();
    await expect(page).toHaveURL(/\/hi\/pricing\/?$/);
    await expect(page.locator("main h1")).toContainText("सरल प्लान");
  });

  test("home page: hero, rotating language name, FAQ by keyboard, demo button", async ({
    page,
  }) => {
    await page.goto(`${SITE_URL}/en`);
    await expect(page).toHaveTitle("Eigen Estate — AI property advisor for Indian real estate");
    const h1 = page.locator("main h1");
    await expect(h1).toContainText("now fluent in 11 Indian languages");

    // The word changes every 2.2 seconds, without moving the page.
    const word = page.locator("[data-rotating-word]");
    const first = await word.textContent();
    const before = await page.locator(".hero-lead").boundingBox();
    await expect(word).not.toHaveText(first ?? "", { timeout: 5_000 });
    const after = await page.locator(".hero-lead").boundingBox();
    expect(after?.y).toBe(before?.y);

    // FAQ opens with the keyboard.
    const faq = page.locator("section.faq details").first();
    await faq.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(faq).toHaveAttribute("open", "");

    // Voice samples: disabled until generated, playable once they exist.
    const samples = page.locator("[data-voice-sample]");
    const count = await samples.count();
    expect(count).toBe(4);
    if (await samples.first().isDisabled()) {
      await expect(page.getByText("Sample coming soon").first()).toBeVisible();
    } else {
      await samples.first().click();
      // A sample that fails to play resets the button, so a pressed button means it is playing.
      await page.waitForTimeout(500);
      await expect(samples.first()).toHaveAttribute("aria-pressed", "true");
    }

    // "Book a demo" reaches the form.
    await page
      .locator("main")
      .getByRole("link", { name: /book a demo/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/en\/demo\/?$/);
    await expect(page.locator("#demo-form")).toBeVisible();
  });

  test("home page: the language name stays still with reduced motion", async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${SITE_URL}/en`);
    const word = page.locator("[data-rotating-word]");
    const first = await word.textContent();
    await page.waitForTimeout(5_000);
    await expect(word).toHaveText(first ?? "");
    await context.close();
  });

  test("demo form creates a lead in the Eigen Estate CRM with consent evidence", async ({
    page,
  }) => {
    await page.goto(`${SITE_URL}/en/demo`);
    const uniquePhone = `+9198${String(Date.now()).slice(-8)}`;
    await page.fill("#demo-name", "Aarav Mehta");
    await page.fill("#demo-company", "Mehta Realtors");
    await page.selectOption("#demo-role", "Owner / Founder");
    await page.fill("#demo-city", "Pune");
    await page.fill("#demo-phone", uniquePhone);
    await page.fill("#demo-email", "aarav.demo@example.com");
    await page.selectOption("#demo-team-size", "6–20");
    await page.fill("#demo-message", "Interested in WhatsApp and voice advisor.");
    await page.check("#demo-consent");
    await page.click("#demo-submit");

    await expect(page.locator("#demo-success")).toBeVisible({ timeout: 15_000 });

    const db = createDb({ url: TEST_DATABASE_URL });
    try {
      const contact = await db.withOrg(PLATFORM_ORG_ID, async (tx) => {
        const phoneRow = await tx.contactPhone.findFirst({
          where: { e164: uniquePhone },
          include: { contact: true },
        });
        if (!phoneRow) return null;
        const consents = await tx.consentRecord.findMany({
          where: { contactId: phoneRow.contactId },
        });
        const notes = await tx.activity.findMany({
          where: { contactId: phoneRow.contactId, type: "NOTE" },
        });
        return { contact: phoneRow.contact, consents, notes };
      });

      expect(contact).not.toBeNull();
      expect(contact!.contact.name).toBe("Aarav Mehta");
      expect(contact!.consents.length).toBeGreaterThanOrEqual(4);
      expect(contact!.consents[0]?.evidence).toContain("Checkbox ticked");
      expect(contact!.consents[0]?.source).toContain("2026-12-06-v1");
      expect(contact!.notes[0]?.body).toContain("Mehta Realtors");
    } finally {
      await db.disconnect();
    }
  });

  test("embedded AI chat widget opens and answers a question", async ({ page }) => {
    await page.goto(`${SITE_URL}/en`);
    const host = page.locator("div[data-eigen-chat]");
    await expect(host).toBeAttached({ timeout: 15_000 });

    const launcher = host.locator("button.launcher");
    await expect(launcher).toBeVisible({ timeout: 15_000 });
    await launcher.click();

    const consentCheckbox = host.locator('input[type="checkbox"]');
    await consentCheckbox.check();
    await host.locator('button.btn[type="submit"]').click();

    const input = host.getByRole("textbox");
    await expect(input).toBeVisible({ timeout: 10_000 });
    await input.fill("What does Eigen Estate do?");
    await host.getByRole("button", { name: "Send", exact: true }).click();

    await expect(host.locator(".msg.ADVISOR").last()).toBeVisible({ timeout: 15_000 });
  });

  test("sitemap.xml and robots.txt are valid", async ({ request }) => {
    const robots = await request.get(`${SITE_URL}/robots.txt`);
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toContain("Sitemap:");

    const sitemap = await request.get(`${SITE_URL}/sitemap.xml`);
    expect(sitemap.status()).toBe(200);
    const xml = await sitemap.text();
    expect(xml).toContain("<urlset");
    expect(xml).toContain("/en</loc>");
    expect(xml).toContain("/hi/pricing</loc>");
    expect(xml).not.toContain("/hi</loc>");
    expect(xml).toContain('hreflang="hi"');
  });

  test("pages pass axe accessibility checks with no serious or critical issues", async ({
    page,
  }) => {
    for (const path of [
      "/en",
      "/hi/features",
      "/en/features",
      "/en/pricing",
      "/en/demo",
      "/en/legal/terms",
    ]) {
      await page.goto(`${SITE_URL}${path}`);
      const results = await new AxeBuilder({ page })
        .exclude("div[data-eigen-chat]")
        .withTags(["wcag2a", "wcag2aa"])
        .analyze();
      const serious = results.violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
      expect(serious, `Axe violations on ${path}: ${JSON.stringify(serious)}`).toEqual([]);
    }
  });
});
