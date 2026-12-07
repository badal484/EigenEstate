import { expect, type Page, test } from "@playwright/test";
import { fakeMobile, inviteMember } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

/** India time parts of a moment. */
function ist(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

/**
 * Minutes to move the company clock forward so it is daytime (10:30 India time or later and
 * before 18:00): messages are then sent at once instead of waiting for quiet hours to end.
 */
function minutesToDaytime(now = new Date()): number {
  const { hour, minute } = ist(now);
  const current = hour * 60 + minute;
  const target = 10 * 60 + 30;
  if (current >= target && current < 18 * 60) return 0;
  return (target - current + 24 * 60) % (24 * 60);
}

async function setClock(page: Page, minutes: number) {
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

async function customerSays(page: Page, phone: string, name: string, text: string) {
  await page.goto("/dev/simulator");
  await page.getByLabel("Customer phone").fill(phone);
  await page.getByLabel("Customer name (WhatsApp profile)").fill(name);
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Send to the company" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("", { timeout: 10_000 });
}

/** Reloads until the check passes (the worker processes things in the background). */
async function eventually(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 60_000, intervals: [1_000] });
}

test(
  "WhatsApp in, inbox reply with delivered and read, STOP blocks marketing",
  { tag: "@smoke" },
  async ({ page, browser }) => {
    test.setTimeout(180_000);
    const { company } = await ownerWithCompany(page, "Messaging");
    const agent = await inviteMember(page, browser, company, "Agent", "InboxAgent");

    // "Connect WhatsApp" is on the checklist until a WhatsApp channel is connected.
    await page.goto("/");
    await page.getByRole("button", { name: /Show all steps|Show fewer steps/ }).waitFor();
    const showAll = page.getByRole("button", { name: "Show all steps" });
    if (await showAll.isVisible()) await showAll.click();
    await expect(page.getByText("Connect WhatsApp")).toBeVisible();
    await connectSimulated(page);
    await setClock(page, minutesToDaytime());
    await page.goto("/");
    await page.getByRole("button", { name: /Show all steps|Show fewer steps/ }).waitFor();
    const showAll2 = page.getByRole("button", { name: "Show all steps" });
    if (await showAll2.isVisible()) await showAll2.click();
    await expect(
      page.locator("li", { hasText: "Connect WhatsApp" }).getByText("Done"),
    ).toBeVisible();

    // A customer writes on WhatsApp.
    const buyer = "Kavita Simulated Buyer";
    const phone = `+91 ${fakeMobile()}`;
    await customerSays(page, phone, buyer, "Is the 2 BHK still available?");

    // It appears in the inbox as a new contact.
    await page.goto("/inbox");
    await eventually(page, async () => {
      await expect(page.getByRole("button", { name: new RegExp(buyer) })).toBeVisible({
        timeout: 2_000,
      });
    });

    // The owner gives the contact to the agent.
    await page.goto("/contacts");
    await page.getByRole("link", { name: buyer }).click();
    await page.getByLabel("Assign to").selectOption({ label: agent.person.name });
    await page.getByLabel("Reason").fill("Handles WhatsApp leads");
    await page.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(page.getByText("Assigned.")).toBeVisible();

    // The agent replies from the inbox (free text: inside the 24-hour window).
    const reply = "Yes, it is. Would you like to visit on Saturday?";
    await agent.page.goto("/inbox");
    await agent.page.getByRole("button", { name: new RegExp(buyer) }).click();
    await expect(agent.page.getByTestId("thread")).toContainText("Is the 2 BHK still available?");
    await agent.page.getByLabel("Reply").fill(reply);
    await agent.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(agent.page.getByTestId("thread")).toContainText(reply);

    // The provider (simulator) receives it; it reports delivered, then read.
    await page.goto("/dev/simulator");
    const sent = page.getByTestId("sim-outbox").locator("li", { hasText: reply });
    await expect(sent).toBeVisible({ timeout: 30_000 });
    await sent.getByRole("button", { name: "Delivered" }).click();
    await eventually(page, async () => {
      await expect(
        page
          .getByTestId("sim-outbox")
          .locator("li", { hasText: reply })
          .locator("span")
          .first()
          .getByText("Delivered", { exact: true }),
      ).toBeVisible({ timeout: 2_000 });
    });
    await page
      .getByTestId("sim-outbox")
      .locator("li", { hasText: reply })
      .getByRole("button", { name: "Read" })
      .click();
    await eventually(page, async () => {
      await expect(
        page
          .getByTestId("sim-outbox")
          .locator("li", { hasText: reply })
          .locator("span")
          .first()
          .getByText("Read", { exact: true }),
      ).toBeVisible({ timeout: 2_000 });
    });

    // The agent sees "Read" on the message.
    await eventually(agent.page, async () => {
      await agent.page.getByRole("button", { name: new RegExp(buyer) }).click();
      await expect(
        agent.page.getByTestId("thread").locator("li", { hasText: reply }).getByText("Read"),
      ).toBeVisible({ timeout: 2_000 });
    });

    // The customer sends STOP: a marketing message to them is now blocked, with the reason.
    await customerSays(page, phone, buyer, "STOP");
    await page.goto("/messages");
    await eventually(page, async () => {
      await expect(page.getByText("opt_out_confirmed").first()).toBeVisible({ timeout: 2_000 });
    });
    await page.goto("/contacts");
    await page.getByRole("link", { name: buyer }).click();
    const send = page.getByRole("region", { name: "Send a message" });
    await send.getByLabel("Template").selectOption({ label: "new_project_launch (Marketing)" });
    for (const field of ["project", "locality"]) {
      await send
        .getByLabel(field, { exact: true })
        .fill(field === "project" ? "Test Heights" : "Baner");
    }
    await send.getByRole("button", { name: "Send", exact: true }).click();
    const result = page.getByTestId("send-result");
    await expect(result.getByText("Blocked")).toBeVisible();
    await expect(result.getByText(/Permission withdrawn/)).toBeVisible();

    await agent.context.close();
  },
);

test("a site visit sends a confirmation now and reminders at the right times", async ({ page }) => {
  test.setTimeout(150_000);
  await ownerWithCompany(page, "Visits");
  await connectSimulated(page);
  const offset = minutesToDaytime();
  await setClock(page, offset);

  const buyer = "Rohan Visit Buyer";
  await customerSays(page, `+91 ${fakeMobile()}`, buyer, "I want to see the flat");
  await page.goto("/contacts");
  await eventually(page, async () => {
    await expect(page.getByRole("link", { name: buyer })).toBeVisible({ timeout: 2_000 });
  });

  // Visit in three days (company time) at 11:00 India time.
  const companyNow = new Date(Date.now() + offset * 60_000);
  const visitDay = ist(new Date(companyNow.getTime() + 3 * 24 * 3_600_000)).date;
  await page.goto("/visits");
  await page.getByRole("button", { name: "+ Schedule a site visit" }).click();
  await page.getByLabel("Contact", { exact: true }).fill("Rohan");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByRole("list", { name: "Matching contacts" })
    .getByRole("button", { name: new RegExp(buyer) })
    .click();
  await page.getByLabel("Date and time").fill(`${visitDay}T11:00`);
  await page.getByRole("button", { name: "Schedule visit" }).click();

  // Confirmation sent at once; both reminders waiting for their time.
  const row = (template: string) => page.getByRole("row", { name: new RegExp(template) });
  await page.goto("/messages");
  await eventually(page, async () => {
    await expect(row("site_visit_confirmed").getByText("Sent")).toBeVisible({ timeout: 2_000 });
    await expect(row("site_visit_reminder_1d").getByText("Scheduled")).toBeVisible({
      timeout: 2_000,
    });
    await expect(row("site_visit_reminder_2h").getByText("Scheduled")).toBeVisible({
      timeout: 2_000,
    });
  });

  // Move the company clock to the day before the visit, 11:05: the 1-day reminder goes.
  const visitAt = new Date(`${visitDay}T11:00:00+05:30`).getTime();
  const target = visitAt - 24 * 3_600_000 + 5 * 60_000;
  await setClock(page, Math.ceil((target - Date.now()) / 60_000));
  await page.goto("/messages");
  await eventually(page, async () => {
    await expect(row("site_visit_reminder_1d").getByText("Sent")).toBeVisible({ timeout: 2_000 });
    await expect(row("site_visit_reminder_2h").getByText("Scheduled")).toBeVisible({
      timeout: 2_000,
    });
  });
});

test("edit a template in Hindi and preview it", async ({ page }) => {
  test.setTimeout(90_000);
  await ownerWithCompany(page, "Templates");
  await page.goto("/settings/templates");
  await expect(async () => {
    await page.reload();
    await page.getByRole("link", { name: "site_visit_confirmed" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("main").getByLabel("Language").selectOption({ label: "हिन्दी" });
  const whatsapp = page.getByRole("region", { name: "WhatsApp" });
  await whatsapp.getByRole("button", { name: "Edit (creates a new version)" }).click();
  await whatsapp
    .getByLabel("Text", { exact: true })
    .fill("नमस्ते {{name}}, {{project}} पर आपकी साइट विज़िट {{visit_time}} को पक्की है।");
  await whatsapp.getByRole("button", { name: "Preview" }).click();
  const preview = whatsapp.getByTestId("preview");
  await expect(preview).toContainText("पर आपकी साइट विज़िट");
  await expect(preview).not.toContainText("{{");
  await whatsapp.getByRole("button", { name: "Save as new version" }).click();
  await expect(whatsapp.getByText("Version 2", { exact: false })).toBeVisible();
  await expect(whatsapp.getByText("Draft")).toBeVisible();
});
