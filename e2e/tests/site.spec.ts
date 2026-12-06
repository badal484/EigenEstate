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
        const path = slug ? `/${locale}/${slug}` : `/${locale}`;
        const res = await page.goto(`${SITE_URL}${path}`);
        expect(res?.status(), `GET ${path}`).toBe(200);
        await expect(page.locator("h1").first()).toBeVisible();

        const hrefs = await page
          .locator("a[href]")
          .evaluateAll((els) => els.map((e) => e.getAttribute("href") || ""));
        for (const href of hrefs) {
          if (href.startsWith("/") && !href.startsWith("//")) {
            discoveredLinks.add(href.split("#")[0]);
          }
        }
      }
    }

    for (const link of discoveredLinks) {
      const resp = await request.get(`${SITE_URL}${link}`);
      expect(resp.status(), `Internal link ${link}`).toBe(200);
    }
  });

  test("root redirects by browser language and language switcher works", async ({
    browser,
    page,
  }) => {
    // Default English redirect
    await page.goto(`${SITE_URL}/`);
    await expect(page).toHaveURL(/\/en\/?$/);

    // Hindi browser preference redirects to /hi
    const hiContext = await browser.newContext({ locale: "hi-IN" });
    const hiPage = await hiContext.newPage();
    await hiPage.goto(`${SITE_URL}/`);
    await expect(hiPage).toHaveURL(/\/hi\/?$/);
    await hiContext.close();

    // Language switcher on pricing page
    await page.goto(`${SITE_URL}/en/pricing`);
    await page.getByTestId("language-switcher-toggle").click();
    await page.getByTestId("switch-lang-hi").click();
    await expect(page).toHaveURL(/\/hi\/pricing\/?$/);
    await expect(page.locator("main h1")).toContainText("सरल प्लान");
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
    expect(xml).toContain("/hi</loc>");
    expect(xml).toContain('hreflang="hi"');
  });

  test("pages pass axe accessibility checks with no serious or critical issues", async ({
    page,
  }) => {
    for (const path of ["/en", "/hi", "/en/features", "/en/pricing", "/en/demo"]) {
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
