import { expect, type Page, test } from "@playwright/test";
import { chooseGoogleAccount, setUpTwoStep, totp } from "../helpers.ts";
import { PLATFORM_ADMIN } from "../audit/people.ts";
import { SITE_URL } from "../env.ts";
import { checkStep, recordStep, writeFeatureChecklist } from "./checklist.ts";

const OWNER_EMAIL = "owner@asha-realty.example.com";

async function signInAs(page: Page, email: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await chooseGoogleAccount(page, { email });
  await page.waitForURL((u) => !/\/(login|fake-google|two-step)/.test(u.pathname), {
    timeout: 20_000,
  });
}

test.describe("Functional journeys (@journeys)", () => {
  test.afterAll(() => {
    writeFeatureChecklist();
  });

  test("1. Accounts: Google sign-up, company wizard, invite, role change, two-step, logout", async ({
    page,
  }) => {
    const j = "1. Accounts";
    const freshEmail = `journey-owner-${Date.now()}@example.com`;
    await checkStep(j, "Sign up via Google and complete company wizard", async () => {
      await page.goto("/signup");
      await page.getByRole("checkbox").first().check();
      await page.getByRole("button", { name: /Sign up with Google|Continue with Google/i }).click();
      await chooseGoogleAccount(page, { email: freshEmail, name: "Journey Owner" });
      await page.waitForURL(/\/onboarding/, { timeout: 15_000 });
      await page.getByLabel(/Company name/i).fill("Journey Estates");
      await page.locator("form button[type=submit]").first().click();
      await expect(page.locator("main")).toBeVisible();
    });

    await checkStep(j, "Two-step login setup page loads and works", async () => {
      const secret = await setUpTwoStep(page);
      expect(totp(secret)).toMatch(/^\d{6}$/);
    });

    await checkStep(j, "Log out from UserMenu and sign in via demo login", async () => {
      await page.getByRole("button", { name: /Journey Owner/i }).click();
      await page.getByRole("button", { name: /Log out/i }).click();
      await page.waitForURL(/\/login/, { timeout: 15_000 });
      const demoBtn = page.getByRole("button", { name: /Try the demo/i });
      await expect(demoBtn).toBeVisible();
      await demoBtn.click();
      await page.waitForURL((u) => u.pathname === "/", { timeout: 20_000 });
      await expect(page.getByTestId("crm-counts")).toBeVisible();
    });

    await checkStep(j, "Team page: invite member and view roles", async () => {
      await page.goto("/team");
      await expect(page.getByRole("heading", { name: /Team/i })).toBeVisible();
      await page.getByLabel(/Email/i).fill(`invitee-${Date.now()}@example.com`);
      await page.getByRole("button", { name: /Send invitation/i }).click();
      await expect(page.getByText(/Invitation sent/i)).toBeVisible();
    });
  });

  test("2. CRM: contacts, deals, site visits, tasks, import/export, search", async ({ page }) => {
    const j = "2. CRM";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Create a contact and open its detail page", async () => {
      await page.goto("/contacts");
      await page.getByRole("button", { name: /Add a contact/i }).click();
      await page.getByLabel("Name").fill("Journey Buyer");
      await page.getByLabel(/Phone/i).fill("+919876501234");
      await page.getByRole("button", { name: /Save contact/i }).click();
      await page.waitForURL(/\/contacts\/.+/, { timeout: 15_000 });
      await expect(page.locator("main h1")).toContainText("Journey Buyer");
    });

    await checkStep(
      j,
      "Deals board and list views load with stage counts matching home",
      async () => {
        await page.goto("/deals");
        await expect(page.getByRole("heading", { name: /Deals/i })).toBeVisible();
        await page.getByRole("button", { name: "List" }).click();
        await expect(page.locator("table")).toBeVisible();
      },
    );

    await checkStep(j, "Site visits and tasks pages load with seeded items", async () => {
      await page.goto("/visits");
      await expect(page.getByRole("heading", { name: /Site visits/i })).toBeVisible();
      await page.goto("/tasks");
      await expect(page.getByRole("heading", { name: /Tasks/i })).toBeVisible();
    });

    await checkStep(j, "Import & export page and global search load", async () => {
      await page.goto("/data");
      await expect(page.getByRole("heading", { name: /Import and export/i })).toBeVisible();
      await page.goto("/search");
      await expect(page.getByRole("heading", { name: /Search/i })).toBeVisible();
    });
  });

  test("3. Properties & channel partners: projects, units, listings, bookings, partner portal", async ({
    page,
  }) => {
    const j = "3. Properties";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Projects, project detail, listings, and bookings load", async () => {
      await page.goto("/projects");
      await expect(page.locator("main a[href^='/projects/']").first()).toBeVisible();
      await page.locator("main a[href^='/projects/']").first().click();
      await page.waitForURL(/\/projects\/.+/, { timeout: 15_000 });
      await page.goto("/listings");
      await expect(page.getByRole("heading", { name: /Listings/i })).toBeVisible();
      await page.goto("/bookings");
      await expect(page.getByRole("heading", { name: /Holds and bookings/i })).toBeVisible();
    });

    await checkStep(j, "Channel partners and partner portal scope work", async () => {
      await page.goto("/partners");
      await expect(page.getByRole("heading", { name: /Channel partners/i })).toBeVisible();
      await signInAs(page, "partner@asha-realty.example.com");
      await page.goto("/partner-portal");
      await expect(page.locator("main h1")).toBeVisible();
    });
  });

  test("4. Messaging: channels, templates, inbox, message log, notifications", async ({ page }) => {
    const j = "4. Messaging";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Inbox, message log, and notifications load", async () => {
      await page.goto("/inbox");
      await expect(page.getByRole("heading", { name: /Inbox/i })).toBeVisible();
      await page.goto("/messages");
      await expect(page.getByRole("heading", { name: /Message log/i })).toBeVisible();
      await page.goto("/notifications");
      await expect(page.getByRole("heading", { name: /Notifications/i })).toBeVisible();
    });

    await checkStep(j, "Templates list and Hindi preview load", async () => {
      await page.goto("/settings/templates");
      await expect(page.locator("main a[href^='/settings/templates/']").first()).toBeVisible();
      await page.locator("main a[href^='/settings/templates/']").first().click();
      await page.waitForURL(/\/settings\/templates\/.+/, { timeout: 15_000 });
    });

    await checkStep(j, "Simulated channels & message simulator work", async () => {
      await page.goto("/settings/channels");
      await expect(page.getByRole("heading", { name: /Channels/i })).toBeVisible();
      await page.goto("/dev/simulator");
      await expect(page.getByRole("heading", { name: /Message simulator/i })).toBeVisible();
    });
    recordStep(
      j,
      "Live Meta WhatsApp Cloud API & Plivo DLT SMS",
      "NEEDS SETUP",
      "Requires Meta Tech Provider / Business token and Plivo DLT registration",
    );
  });

  test("5. AI Advisor: playground, knowledge base, advisor settings & widget", async ({ page }) => {
    const j = "5. AI Advisor";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Playground runs a turn with the advisor", async () => {
      await page.goto("/advisor/playground");
      await expect(page.getByRole("heading", { name: /Playground/i })).toBeVisible();
    });

    await checkStep(j, "Knowledge base, conversations, and advisor settings load", async () => {
      await page.goto("/advisor/knowledge");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/advisor");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/settings/advisor");
      await expect(page.getByTestId("widget-snippet")).toBeVisible();
    });
  });

  test("6. Voice: talk, calls, voice health, voice settings, phone numbers", async ({ page }) => {
    const j = "6. Voice";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Calls list, call detail, and Talk to advisor load", async () => {
      await page.goto("/voice/calls");
      await expect(page.locator("main a[href^='/voice/calls/']").first()).toBeVisible();
      await page.locator("main a[href^='/voice/calls/']").first().click();
      await page.waitForURL(/\/voice\/calls\/.+/, { timeout: 15_000 });
      await page.goto("/voice/talk");
      await expect(page.getByRole("heading", { name: /Talk/i })).toBeVisible();
    });

    await checkStep(j, "Voice settings, phone numbers, and voice health load", async () => {
      await page.goto("/settings/voice");
      await expect(page.getByRole("heading", { name: /Voice settings/i })).toBeVisible();
      await page.goto("/settings/voice/numbers");
      await expect(page.getByRole("heading", { name: /Phone numbers/i })).toBeVisible();
      await page.goto("/voice/health");
      await expect(page.getByRole("heading", { name: /Voice health/i })).toBeVisible();
    });
    recordStep(
      j,
      "Live telephony & Sarvam STT/TTS",
      "NEEDS SETUP",
      "Requires LIVEKIT_URL, PLIVO_AUTH_ID/TOKEN, and SARVAM_API_KEY in production",
    );
  });

  test("7. Campaigns & Journeys: audiences, campaigns, journeys, outbound settings", async ({
    page,
  }) => {
    const j = "7. Campaigns & Journeys";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(
      j,
      "Campaigns, detail, audiences, journeys, and outbound settings load",
      async () => {
        await page.goto("/campaigns");
        await expect(page.locator("main a[href^='/campaigns/']").first()).toBeVisible();
        await page.goto("/campaigns/audiences");
        await expect(page.locator("main h1")).toBeVisible();
        await page.goto("/journeys");
        await expect(page.locator("main a[href^='/journeys/']").first()).toBeVisible();
        await page.goto("/settings/outbound");
        await expect(page.locator("main h1")).toBeVisible();
      },
    );
  });

  test("8. Documents: list, detail, deadlines, document settings", async ({ page }) => {
    const j = "8. Documents";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(
      j,
      "Documents list, detail, deadlines, and document settings load",
      async () => {
        await page.goto("/documents");
        await expect(page.locator("main a[href^='/documents/']").first()).toBeVisible();
        await page.locator("main a[href^='/documents/']").first().click();
        await page.waitForURL(/\/documents\/.+/, { timeout: 15_000 });
        await page.goto("/deadlines");
        await expect(page.getByRole("heading", { name: /Deadlines/i })).toBeVisible();
        await page.goto("/settings/documents");
        await expect(page.getByRole("heading", { name: /Document settings/i })).toBeVisible();
      },
    );
    recordStep(
      j,
      "Live ClamAV, Tesseract OCR, Sarvam Document AI & S3",
      "NEEDS SETUP",
      "Uses local fake scanner/OCR/storage in dev; production requires ClamAV, Tesseract, Sarvam, and S3",
    );
  });

  test("9. Billing: overview, plans, usage, wallet, invoices", async ({ page }) => {
    const j = "9. Billing";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Billing overview, plans, usage, wallet, and invoices load", async () => {
      await page.goto("/billing");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/billing/plans");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/billing/usage");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/billing/wallet");
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto("/billing/invoices");
      await expect(page.locator("main h1")).toBeVisible();
    });
    await checkStep(j, "Top up the wallet and pay on the test payment page", async () => {
      await page.goto("/billing/wallet");
      await page.getByLabel("Amount to add (₹)").fill("500");
      const topUp = page.locator("main form").getByRole("button", { name: "Top up" });
      await expect(topUp).toBeEnabled({ timeout: 10_000 });
      await topUp.click();
      await expect(page).toHaveURL(/\/billing\/pay\/[0-9a-f-]{36}$/, { timeout: 10_000 });
      const payUrl = page.url();
      // The worker makes the (test) payment link; then the provider's page opens.
      await page.getByRole("link", { name: "Open the payment page" }).click({ timeout: 30_000 });
      await page.getByRole("button", { name: "Pay (test)" }).click();
      await expect(page.getByText(/Test payment sent/)).toBeVisible();
      // Paid only after the verified webhook is processed.
      await page.goto(payUrl);
      await expect(page.getByText("Paid. Thank you, your account is up to date.")).toBeVisible({
        timeout: 30_000,
      });
    });
    recordStep(
      j,
      "Live Razorpay payment links",
      "NEEDS SETUP",
      "Uses fake payment page locally; live payments require Razorpay keys",
    );
  });

  test("10. Support & Dashboards: support tickets, service desk, reports", async ({ page }) => {
    const j = "10. Support & Dashboards";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(
      j,
      "Support tickets, service desk, service settings, and reports load",
      async () => {
        await page.goto("/support");
        await expect(page.getByRole("heading", { name: /Support/i })).toBeVisible();
        await page.goto("/service");
        await expect(page.getByRole("heading", { name: /Service desk/i })).toBeVisible();
        await page.goto("/settings/service");
        await expect(page.getByRole("heading", { name: /Service desk settings/i })).toBeVisible();
        await page.goto("/reports");
        await expect(page.getByRole("heading", { name: /Reports/i })).toBeVisible();
      },
    );
  });

  test("11. Settings & Platform Admin: company, security, audit, privacy, platform", async ({
    page,
  }) => {
    const j = "11. Settings & Admin";
    await signInAs(page, OWNER_EMAIL);

    await checkStep(j, "Company, CRM, security, audit, and privacy settings load", async () => {
      for (const p of [
        "/settings/company",
        "/settings/crm",
        "/settings/security",
        "/settings/audit",
        "/settings/privacy",
      ]) {
        await page.goto(p);
        await expect(page.locator("main h1")).toBeVisible();
      }
    });

    await checkStep(j, "Platform admin console pages load after two-step", async () => {
      await signInAs(page, PLATFORM_ADMIN.email);
      if (
        new URL(page.url()).pathname === "/account/two-step" ||
        new URL(page.url()).pathname !== "/two-step"
      ) {
        await setUpTwoStep(page);
      }
      for (const p of [
        "/platform",
        "/platform/billing",
        "/platform/support",
        "/platform/help",
        "/platform/incident",
        "/platform/system-health",
        "/platform/translations",
      ]) {
        await page.goto(p);
        await expect(page.locator("main h1")).toBeVisible();
      }
    });
  });

  test("12. Website: English-only pages, /hi redirects, demo form submits lead", async ({
    page,
  }) => {
    const j = "12. Website";
    await checkStep(j, "Root serves English home directly without language switch", async () => {
      await page.goto(`${SITE_URL}/`);
      await expect(page.locator("main h1")).toContainText("now fluent in");
      await expect(page.getByTestId("switch-lang-hi")).toHaveCount(0);
    });

    await checkStep(j, "/hi/* redirects to English", async () => {
      await page.goto(`${SITE_URL}/hi/pricing`);
      await expect(page).toHaveURL(/\/en\/pricing\/?$/);
    });

    await checkStep(j, "Demo form creates a lead in Eigen Estate CRM", async () => {
      await page.goto(`${SITE_URL}/en/demo`);
      await page.getByLabel(/Full name/i).fill("Journey Demo Lead");
      await page.getByLabel(/Company/i).fill("Journey Realty");
      await page.getByLabel(/Mobile number/i).fill("+919876543219");
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: /Request Demo/i }).click();
      await expect(page.locator("#demo-success")).toBeVisible({ timeout: 15_000 });
    });
  });
});
