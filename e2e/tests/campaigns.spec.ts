import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { fakeMobile, inviteMember } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

async function addContact(page: Page, name: string) {
  await page.goto("/contacts");
  await page.getByRole("button", { name: "+ Add a contact" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Phone").fill(fakeMobile());
  await page.getByLabel("Email").fill(`buyer-${randomUUID().slice(0, 8)}@example.com`);
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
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

test("a manager builds a campaign, a second person approves it, and 'stop all' blocks the launch", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const { company } = await ownerWithCompany(page, "Campaigns");
  const manager = await inviteMember(page, browser, company, "Manager", "CampaignManager");
  const tag = randomUUID().slice(0, 6);
  await addContact(page, `Visit Buyer ${tag}`);

  // The manager builds a service campaign for an audience and asks for approval.
  const m = manager.page;
  await addAudience(m, `Visitors ${tag}`, tag);
  await m.goto("/campaigns/new");
  await m.getByLabel("Campaign name").fill(`Visit reminders ${tag}`);
  await m.getByLabel("Audience").selectOption({ label: `Visitors ${tag}` });
  await m.getByLabel("Why is this a service message?").fill("Reminder of booked site visits");
  await m.getByLabel("Variant A").selectOption("site_visit_reminder_1d");
  await m.getByRole("button", { name: "Save draft" }).click();
  await expect(m.getByRole("heading", { name: `Visit reminders ${tag}`, level: 1 })).toBeVisible();
  const campaignUrl = m.url();
  await m.getByRole("button", { name: "Ask for approval" }).click();
  await expect(
    m.getByText("Waiting for approval by someone other than the builder."),
  ).toBeVisible();
  // The builder sees no approve button and cannot launch yet.
  await expect(m.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(m.getByRole("button", { name: "Launch" })).toHaveCount(0);

  // The owner approves it.
  await page.goto(campaignUrl);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/^Approved by .+\. Ready to launch\.$/)).toBeVisible();

  // The owner stops all outbound: the launch is refused.
  await page.goto("/campaigns");
  await confirm(page, "Stop everything now");
  await expect(page.getByText(/are stopped for this company/)).toBeVisible();
  await m.goto(campaignUrl);
  await m.getByRole("button", { name: "Launch" }).click();
  await expect(m.getByText("All outbound messages and calls are stopped right now.")).toBeVisible();

  // Allowed again: the launch works and the campaign is scheduled.
  await page.goto("/campaigns");
  await confirm(page, "Allow outbound again");
  await expect(page.getByText(/Automated messages and calls are allowed/)).toBeVisible();
  await m.goto(campaignUrl);
  await m.getByRole("button", { name: "Launch" }).click();
  await expect(m.getByText(/^Launched\./)).toBeVisible();
  await m.goto("/campaigns");
  await expect(
    m.getByRole("row", { name: new RegExp(`Visit reminders ${tag}`) }).getByText("Scheduled"),
  ).toBeVisible();
  await manager.context.close();
});

test("an audience shows who can be reached before anything is sent", async ({ page }) => {
  test.setTimeout(120_000);
  await ownerWithCompany(page, "Audience");
  const tag = randomUUID().slice(0, 6);
  await addContact(page, `Reach One ${tag}`);
  await addContact(page, `Reach Two ${tag}`);
  await addAudience(page, `Reach ${tag}`, tag);

  const row = page.getByRole("row", { name: new RegExp(`Reach ${tag}`) });
  await expect(row.getByText("Live")).toBeVisible();
  await row.getByRole("button", { name: "Who can be reached?" }).click();
  await page.getByLabel("Purpose").selectOption({ label: "Service" });
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByText("In the audience")).toBeVisible();
  const sample = page.getByRole("table", { name: "Sample of 20 contacts" });
  await expect(sample.getByText(`Reach One ${tag}`)).toBeVisible();
  await expect(sample.getByText(`Reach Two ${tag}`)).toBeVisible();
});

test("starter journeys start off; turning one on and editing it makes a new version", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await ownerWithCompany(page, "Journeys");
  // The worker installs the six starter journeys when the company is created, all switched off.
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

  await row.getByRole("link", { name: "New lead follow-up" }).click();
  await expect(page.getByRole("heading", { name: "New lead follow-up", level: 1 })).toBeVisible();
  await page.getByLabel("Wait (minutes)").first().fill("45");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Saved as a new version. People already inside stay on their version."),
  ).toBeVisible();
  await expect(page.getByText("Version 2")).toBeVisible();
});
