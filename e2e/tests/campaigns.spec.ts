import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { fakeMobile, inviteMember, openCrmSettings } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

/**
 * Campaigns and journeys in the browser, with the fake providers, simulated calls and the
 * message simulator's company clock (the server's clock moved forward; never the browser's).
 */

const IST = 330 * 60_000;

/**
 * The first Monday-to-Saturday moment at hh:mm India time after `after` (the company's default
 * calling days and window are Monday to Saturday, 10:00 to 19:00).
 */
function nextWeekdayAt(hour: number, minute: number, after: number): number {
  const local = new Date(after + IST);
  for (let d = 0; d < 10; d++) {
    const t =
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d, hour, minute) -
      IST;
    const weekday = new Date(t + IST).getUTCDay();
    if (t > after + 60_000 && weekday >= 1 && weekday <= 6) return t;
  }
  throw new Error("no weekday found");
}

/** Moves the company clock so that "now" is the given instant. */
async function clockTo(page: Page, instant: number) {
  const minutes = Math.ceil((instant - Date.now()) / 60_000);
  await page.goto("/dev/simulator");
  await page.getByLabel("Move forward (minutes)").fill(String(minutes));
  await page.getByRole("button", { name: "Set", exact: true }).click();
  await expect(page.getByText(`(moved forward ${minutes} minutes)`)).toBeVisible();
}

async function connectSimulated(page: Page) {
  await page.goto("/dev/simulator");
  await page.getByRole("button", { name: "Connect simulated channels" }).click();
  await expect(page.getByText("Simulated channels ready.")).toBeVisible();
}

/** Reloads until the check passes (the worker does things in the background). */
async function eventually(page: Page, check: () => Promise<void>, timeout = 45_000) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout, intervals: [1_000, 2_000] });
}

async function addContact(page: Page, name: string, phone = fakeMobile()) {
  await page.goto("/contacts");
  await page.getByRole("button", { name: "+ Add a contact" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone").fill(phone);
  await page.getByLabel("Email").fill(`buyer-${randomUUID().slice(0, 8)}@example.com`);
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  return phone;
}

/** On the contact page: record the customer's permission for one channel (service). */
async function recordPermission(page: Page, channel: "WHATSAPP" | "CALL") {
  const card = page.getByRole("region", { name: "Permission to contact" });
  await card.getByText("Record permission").click();
  await card.getByLabel("Channel").selectOption(channel);
  await card.getByLabel("Purpose").selectOption("SERVICE");
  await card.getByLabel("Status").selectOption("GRANTED");
  await card.getByLabel("How it was given").fill("Site office form");
  await card.getByLabel("Evidence").fill("Signed form, 5 December 2026");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Permission recorded.")).toBeVisible();
}

async function addAudience(page: Page, name: string, nameContains: string) {
  await page.goto("/campaigns/audiences");
  await page.getByRole("button", { name: "New audience" }).click();
  await page.getByLabel("Audience name").fill(name);
  await page.getByLabel("Name, phone or email contains").fill(nameContains);
  await page.getByRole("button", { name: "Save audience" }).click();
  await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
}

async function confirm(page: Page, button: string) {
  await page.getByRole("button", { name: button }).click();
  await page.getByRole("button", { name: "Yes, continue" }).click();
}

test("WhatsApp campaign: blocked reasons, approval by a second person, sent by the fake provider, results", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const { company } = await ownerWithCompany(page, "Campaigns");
  const manager = await inviteMember(page, browser, company, "Manager", "CampaignManager");
  await connectSimulated(page);
  const tag = randomUUID().slice(0, 6);
  // Two buyers; only one has given permission for WhatsApp.
  const yesPhone = await addContact(page, `Yes Buyer ${tag}`);
  await recordPermission(page, "WHATSAPP");
  await addContact(page, `No Buyer ${tag}`);

  // The manager builds the audience and sees who can be reached, and why not.
  const m = manager.page;
  await addAudience(m, `Visitors ${tag}`, tag);
  const row = m.getByRole("row", { name: new RegExp(`Visitors ${tag}`) });
  await row.getByRole("button", { name: "Who can be reached?" }).click();
  await m.getByLabel("Purpose").selectOption({ label: "Service" });
  await m.getByRole("button", { name: "Check now" }).click();
  await expect(m.getByText(/No permission recorded/).first()).toBeVisible();
  const sample = m.getByRole("table", { name: "Sample of 20 contacts" });
  await expect(sample.getByText(`Yes Buyer ${tag}`)).toBeVisible();

  // A service campaign on WhatsApp, sent for approval.
  await m.goto("/campaigns/new");
  await m.getByLabel("Campaign name").fill(`Welcome ${tag}`);
  await m.getByLabel("Audience").selectOption({ label: `Visitors ${tag}` });
  await m.getByLabel("Why is this a service message?").fill("Welcome note for people who enquired");
  await m.getByLabel("Variant A").selectOption("welcome");
  await m.getByRole("button", { name: "Save draft" }).click();
  await expect(m.getByRole("heading", { name: `Welcome ${tag}`, level: 1 })).toBeVisible();
  const campaignUrl = m.url();
  await m.getByRole("button", { name: "Ask for approval" }).click();
  await expect(
    m.getByText("You built this campaign, so someone else has to approve it."),
  ).toBeVisible();
  // The builder cannot approve their own campaign.
  await expect(m.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(m.getByRole("button", { name: "Launch" })).toHaveCount(0);

  // The owner approves it.
  await page.goto(campaignUrl);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/^Approved by .+\. Ready to launch\.$/)).toBeVisible();

  // "Stop all outbound" blocks the launch; allowed again, it launches.
  await page.goto("/campaigns");
  await confirm(page, "Stop everything now");
  await expect(page.getByText(/are stopped for this company/)).toBeVisible();
  await m.goto(campaignUrl);
  await m.getByRole("button", { name: "Launch" }).click();
  await expect(m.getByText("All outbound messages and calls are stopped right now.")).toBeVisible();
  await page.goto("/campaigns");
  await confirm(page, "Allow outbound again");
  await expect(page.getByText(/Automated messages and calls are allowed/)).toBeVisible();
  await m.goto(campaignUrl);
  await m.getByRole("button", { name: "Launch" }).click();
  await expect(m.getByText(/^Launched\./)).toBeVisible();

  // The company clock moves to a weekday morning inside the window: the fake WhatsApp
  // provider receives the message for the buyer with permission.
  await clockTo(page, nextWeekdayAt(11, 0, Date.now()));
  await page.goto("/dev/simulator");
  const sent = page.getByTestId("sim-outbox").locator("li", { hasText: yesPhone.slice(-5) });
  await expect(sent.first()).toBeVisible({ timeout: 60_000 });
  await sent.first().getByRole("button", { name: "Delivered" }).click();
  await expect(page.getByText("Reported.").first()).toBeVisible();

  // Results: one delivered, one not reached for lack of permission.
  await eventually(m, async () => {
    await m.goto(campaignUrl);
    const results = m.getByRole("region", { name: "Results" });
    await expect(results.getByText("Delivered", { exact: true })).toBeVisible({ timeout: 2_000 });
    await expect(results.getByText(/Skipped · No permission recorded: 1/)).toBeVisible({
      timeout: 2_000,
    });
  });
  await eventually(m, async () => {
    await m.goto("/campaigns");
    await expect(
      m.getByRole("row", { name: new RegExp(`Welcome ${tag}`) }).getByText("Completed"),
    ).toBeVisible({ timeout: 2_000 });
  });
  await manager.context.close();
});

test("AI call campaign: waits for the calling window, retries a no-answer, records the outcome", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const { company } = await ownerWithCompany(page, "Calls");
  const manager = await inviteMember(page, browser, company, "Manager", "CallManager");
  await connectSimulated(page);
  const tag = randomUUID().slice(0, 6);

  // A service calling number, declared for AI calls.
  await page.goto("/settings/voice/numbers");
  await page.getByRole("button", { name: "Add a number" }).click();
  await page.getByLabel("Number", { exact: true }).fill(`+91${fakeMobile()}`);
  await page.getByLabel("Purpose").selectOption("OUTBOUND_SERVICE");
  await page.getByLabel("Number series").selectOption("MOBILE");
  await page.getByLabel("Provider", { exact: true }).selectOption("FAKE");
  await page.getByLabel("Declared to our telecom provider for automated (AI) calls").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("AI calls declared")).toBeVisible();

  // A buyer who agreed to be called.
  const phone = await addContact(page, `Call Buyer ${tag}`);
  await recordPermission(page, "CALL");

  // The manager builds an AI call campaign; the owner approves; it is launched.
  const m = manager.page;
  await addAudience(m, `Callers ${tag}`, tag);
  await m.goto("/campaigns/new");
  await m.getByLabel("Campaign name").fill(`Visit check ${tag}`);
  await m.getByLabel("Audience").selectOption({ label: `Callers ${tag}` });
  await m
    .getByLabel("Why is this a service message?")
    .fill("Confirming the site visit they booked");
  await m.getByLabel("AI call").check();
  await m.getByLabel("Goal of the call").selectOption("CONFIRM_SITE_VISIT");
  await m.getByRole("button", { name: "Save draft" }).click();
  await expect(m.getByRole("heading", { name: `Visit check ${tag}`, level: 1 })).toBeVisible();
  const campaignUrl = m.url();
  await m.getByRole("button", { name: "Ask for approval" }).click();
  await page.goto(campaignUrl);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/^Approved by .+\. Ready to launch\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Launch" }).click();
  await expect(page.getByText(/^Launched\./)).toBeVisible();

  // 20:00 on a weekday: after the company's calling window (10:00 to 19:00). Nobody is called.
  const evening = nextWeekdayAt(20, 0, Date.now());
  await clockTo(page, evening);
  await page.goto("/dev/simulator");
  await page.waitForTimeout(8_000);
  await page.reload();
  await expect(page.getByText("No AI calls yet.")).toBeVisible();

  // The next weekday at 11:00: the call is placed (simulated). Nobody answers.
  const morning = nextWeekdayAt(11, 0, evening);
  await clockTo(page, morning);
  const calls = page.getByTestId("sim-calls");
  await eventually(page, async () => {
    await expect(calls.getByRole("button", { name: "No answer" })).toBeVisible({
      timeout: 2_000,
    });
  });
  await expect(calls.getByText(`Call Buyer ${tag}`)).toBeVisible();
  await calls.getByRole("button", { name: "No answer" }).click();
  await expect(page.getByText("Reported.").first()).toBeVisible();

  // The contact waits for a retry 4 hours later.
  await eventually(page, async () => {
    await page.goto(campaignUrl);
    const contacts = page.getByRole("table", { name: "Contacts" });
    await expect(contacts.getByText("No answer")).toBeVisible({ timeout: 2_000 });
    await expect(contacts.getByText("Scheduled")).toBeVisible({ timeout: 2_000 });
  });

  // Four hours later the retry is placed, and this time the buyer answers.
  await clockTo(page, morning + 4 * 3_600_000 + 15 * 60_000);
  await eventually(
    page,
    async () => {
      await expect(
        page.getByTestId("sim-calls").getByRole("button", { name: "Answered" }),
      ).toBeVisible({ timeout: 2_000 });
    },
    90_000,
  );
  await page.getByTestId("sim-calls").getByRole("button", { name: "Answered" }).click();
  await expect(page.getByText("Reported.").first()).toBeVisible();

  // The outcome: two calls placed, one answered, the contact done.
  await eventually(page, async () => {
    await page.goto(campaignUrl);
    const results = page.getByRole("region", { name: "Results" });
    await expect(results.getByText("Placed")).toBeVisible({ timeout: 2_000 });
    await expect(page.getByRole("table", { name: "Contacts" }).getByText("Done")).toBeVisible({
      timeout: 2_000,
    });
  });
  const results = page.getByRole("region", { name: "Results" });
  await expect(results.locator("div", { hasText: /^Placed2$/ })).toBeVisible();
  await expect(results.locator("div", { hasText: /^Answered1$/ })).toBeVisible();
  expect(phone).toBeTruthy();
  await manager.context.close();
});

test("new-lead journey: a website lead gets the welcome after 5 minutes and leaves when they reply", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await ownerWithCompany(page, "Journeys");
  await connectSimulated(page);
  const start = nextWeekdayAt(11, 0, Date.now());
  await clockTo(page, start);

  // The starter journeys are installed switched off; the owner turns on the new-lead one.
  await expect(async () => {
    await page.goto("/journeys");
    await expect(page.getByRole("link", { name: "New lead follow-up" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  const row = page.getByRole("row", { name: /New lead follow-up/ });
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Turn on" }).click();
  await expect(row.getByText("On", { exact: true })).toBeVisible();

  // A website form, and a visitor sends an enquiry.
  await openCrmSettings(page, "Website forms");
  await page.getByRole("button", { name: "+ Add a website form" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Main website");
  await page.getByLabel("Website domains").fill("website.example.com");
  await page
    .getByLabel("Consent text shown to visitors (English)")
    .fill("I agree to be contacted about my enquiry.");
  await page.getByRole("button", { name: "Create form" }).click();
  const formCard = page.getByRole("region", { name: "Main website" });
  await formCard.getByRole("button", { name: "Show HTML" }).click();
  const html = await formCard.getByLabel("HTML to paste into your website").inputValue();
  const website = await page.context().newPage();
  await page.context().grantPermissions(["local-network-access"], {
    origin: "https://website.example.com",
  });
  await website.route("https://website.example.com/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><h1>Contact us</h1>${html}</body></html>`,
    }),
  );
  await website.goto("https://website.example.com/contact");
  const buyer = `Journey Lead ${randomUUID().slice(0, 6)}`;
  const phone = fakeMobile();
  await website.getByLabel("Your name").fill(buyer);
  await website.getByLabel("Mobile number").fill(phone);
  await website.getByLabel("I agree to be contacted about my enquiry.").check();
  await website.getByRole("button", { name: "Send enquiry" }).click();
  await expect(website.getByText("Thank you. We will contact you soon.")).toBeVisible();
  await website.close();

  // The lead is inside the journey, waiting 5 minutes.
  await page.goto("/journeys");
  await page.getByRole("link", { name: "New lead follow-up" }).click();
  const journeyUrl = page.url();
  const people = page.getByRole("table", { name: "People in this journey" });
  await eventually(page, async () => {
    await expect(people.getByRole("row", { name: new RegExp(buyer) })).toContainText("wait_5m", {
      timeout: 2_000,
    });
  });

  // Six minutes later the welcome goes out on WhatsApp, and the journey waits a day.
  await clockTo(page, start + 6 * 60_000);
  await page.goto("/dev/simulator");
  await expect(
    page
      .getByTestId("sim-outbox")
      .locator("li", { hasText: phone.slice(-5) })
      .first(),
  ).toBeVisible({ timeout: 60_000 });
  await eventually(page, async () => {
    await page.goto(journeyUrl);
    await expect(people.getByRole("row", { name: new RegExp(buyer) })).toContainText("wait_1d", {
      timeout: 2_000,
    });
  });

  // The customer replies on WhatsApp: they leave the journey at once (no AI call, no task).
  await page.goto("/dev/simulator");
  await page.getByLabel("Customer phone").fill(`+91 ${phone}`);
  await page.getByLabel("Customer name (WhatsApp profile)").fill(buyer);
  await page.getByLabel("Message", { exact: true }).fill("Yes, I am interested. Please call.");
  await page.getByRole("button", { name: "Send to the company" }).click();
  await eventually(page, async () => {
    await page.goto(journeyUrl);
    const person = people.getByRole("row", { name: new RegExp(buyer) });
    await expect(person.getByText("Left")).toBeVisible({ timeout: 2_000 });
    await expect(person.getByText("They reply")).toBeVisible({ timeout: 2_000 });
  });
});

test("an edited journey is saved as a new version", async ({ page }) => {
  test.setTimeout(120_000);
  await ownerWithCompany(page, "Versions");
  await expect(async () => {
    await page.goto("/journeys");
    await expect(page.getByRole("link", { name: "New lead follow-up" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("link", { name: "New lead follow-up" }).click();
  await expect(page.getByRole("heading", { name: "New lead follow-up", level: 1 })).toBeVisible();
  await page.getByLabel("Wait (minutes)").first().fill("45");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Saved as a new version. People already inside stay on their version."),
  ).toBeVisible();
  await expect(page.getByText("Version 2")).toBeVisible();
});
