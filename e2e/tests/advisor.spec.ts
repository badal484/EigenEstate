/**
 * The AI advisor in the browser, with the FAKE (rule-based) model the e2e servers run on:
 * a WhatsApp customer in Hindi finds a 2 BHK and books a visit, a website visitor verifies
 * by code and asks for their next payment, a customer asks for a person and the team takes
 * over, and an admin approves an AI draft.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createProject, fakeMobile, openCrmSettings } from "../crm-helpers.ts";
import { REPO_ROOT } from "../env.ts";
import { ownerWithCompany } from "../helpers.ts";

const UNITS_CSV = [
  "Tower,Unit,Floor,Type,Carpet area,Facing",
  "A,A-101,1,2 BHK,680,East",
  "A,A-102,1,3 BHK,950,North-East",
].join("\n");

/** A project with two units and a price list (680 sq ft x ₹9,500 = ₹64.6 lakh). */
async function projectWithUnits(page: Page, name: string) {
  const projectId = await createProject(page, name);
  await page.getByRole("link", { name: "Add many units from a CSV file" }).click();
  await page.getByLabel("File", { exact: true }).setInputFiles({
    name: "units.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(UNITS_CSV),
  });
  await page.getByRole("button", { name: "Upload and preview" }).click();
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByTestId("import-progress").getByText("Done")).toBeVisible({
    timeout: 30_000,
  });
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("button", { name: "Price lists" }).click();
  await page.getByRole("button", { name: "+ Add a new price list version" }).click();
  await page.getByLabel("Effective from").fill("2026-01-01");
  await page.getByLabel("Base rate").fill("9500");
  await page.getByRole("button", { name: "Save price list" }).click();
  await expect(page.getByText("No price list yet.")).toHaveCount(0);
  return projectId;
}

async function connectSimulated(page: Page) {
  await page.goto("/dev/simulator");
  await page.getByRole("button", { name: "Connect simulated channels" }).click();
  await expect(page.getByText("Simulated channels ready.")).toBeVisible();
}

/** Turns the advisor on for the given channels and opens visit booking for every project. */
async function turnOnAdvisor(
  page: Page,
  modes: { WhatsApp?: string; "Website chat"?: string },
  slots = true,
) {
  await page.goto("/settings/advisor");
  for (const [label, mode] of Object.entries(modes)) {
    await page.getByLabel(label, { exact: true }).selectOption({ label: mode });
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();
  if (slots) {
    await page.getByLabel("Let the advisor book visits for this project").check();
    await page.getByRole("button", { name: "Save slots" }).click();
    await expect(page.getByText("Bookable", { exact: true })).toBeVisible();
  }
}

/** Sends as the customer; the simulator empties the message box once the company received it. */
async function customerSays(page: Page, phone: string, name: string, text: string) {
  await page.goto("/dev/simulator");
  const message = page.getByLabel("Message", { exact: true });
  await expect(async () => {
    await page.getByLabel("Customer phone").fill(phone);
    await page.getByLabel("Customer name (WhatsApp profile)").fill(name);
    await message.fill(text);
    await page.getByRole("button", { name: "Send to the company" }).click();
    await expect(message).toHaveValue("", { timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

/** Waits until the simulator's outbox shows a message with this text. */
async function outboxShows(page: Page, text: string | RegExp) {
  await expect(async () => {
    await page.goto("/dev/simulator");
    await expect(page.getByTestId("sim-outbox").getByText(text).first()).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 45_000, intervals: [1_000] });
}

/** The newest simulated message to this phone (written by the FAKE adapter), e.g. a code. */
function lastMessageTo(phone: string): string | null {
  const dir = join(REPO_ROOT, ".data", "e2e-messages");
  const e164 = phone.replace(/\s/g, "");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse();
  for (const f of files) {
    const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as { to: string; text: string };
    if (m.to === e164) return m.text;
  }
  return null;
}

test("a WhatsApp customer asks in Hindi for a 2 BHK under ₹80 lakh and books a visit", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await ownerWithCompany(page, "AdvisorWa");
  await connectSimulated(page);
  await projectWithUnits(page, "Lakeview Heights (Test)");
  await turnOnAdvisor(page, { WhatsApp: "AI replies" });

  // "Set up the AI advisor" is done on the home checklist.
  await page.goto("/");
  await expect(
    page.locator("li", { hasText: "Set up the AI advisor" }).getByText("Done"),
  ).toBeVisible();

  const phone = `+91 ${fakeMobile()}`;
  await customerSays(page, phone, "Sunita Advisor Buyer", "मुझे 80 लाख के अंदर 2BHK फ्लैट चाहिए");
  // The advisor answers in Hindi with the matching available unit, from the catalogue.
  await outboxShows(page, /ये घर आपकी ज़रूरत से मेल खाते हैं/);
  await expect(
    page
      .getByTestId("sim-outbox")
      .getByText(/Lakeview Heights/)
      .first(),
  ).toBeVisible();
  await expect(
    page
      .getByTestId("sim-outbox")
      .getByText(/एआई सहायक/)
      .first(),
  ).toBeVisible();

  await customerSays(page, phone, "Sunita Advisor Buyer", "2BHK की साइट विज़िट का पहला स्लॉट बुक करो");
  await outboxShows(page, /आपकी साइट विज़िट बुक हो गई है/);

  // The visit is in the CRM, and the confirmation went through the notification hub.
  await page.goto("/visits");
  await expect(page.getByText("Sunita Advisor Buyer").first()).toBeVisible();
  await expect(async () => {
    await page.goto("/messages");
    await expect(
      page.getByRole("row", { name: /site_visit_confirmed/ }).getByText("Sent"),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000, intervals: [1_000] });

  // The dashboard counts the AI conversation and the booked visit.
  await page.goto("/advisor");
  await expect(page.getByRole("link", { name: "Sunita Advisor Buyer" })).toBeVisible();
});

test("a website visitor verifies their phone by code and asks for their next payment", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await ownerWithCompany(page, "AdvisorWeb");
  await connectSimulated(page);
  await projectWithUnits(page, "Garden Court (Test)");

  // A known customer (they wrote on WhatsApp before, so they are a contact).
  const phone = `+91 ${fakeMobile()}`;
  await customerSays(page, phone, "Imran Widget Buyer", "Hello");
  await expect(async () => {
    await page.goto("/contacts");
    await expect(page.getByRole("link", { name: "Imran Widget Buyer" })).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000, intervals: [1_000] });

  // A website key for the company's site, then the chat widget on it.
  await openCrmSettings(page, "Website forms");
  await page.getByRole("button", { name: "+ Add a website form" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Main website");
  await page.getByLabel("Website domains").fill("website.example.com");
  await page
    .getByLabel("Consent text shown to visitors (English)")
    .fill("I agree that my messages are stored to answer me.");
  await page.getByRole("button", { name: "Create form" }).click();
  await turnOnAdvisor(page, { "Website chat": "AI replies" }, false);
  await page
    .getByLabel("Website key")
    .selectOption({ label: "Main website (website.example.com)" });
  await page.getByRole("button", { name: "Save widget" }).click();
  const snippet = page.getByTestId("widget-snippet");
  await expect(snippet).toContainText("eigen-chat.js");
  const html = (await snippet.textContent())!;

  const website = await page.context().newPage();
  await page.context().grantPermissions(["local-network-access"], {
    origin: "https://website.example.com",
  });
  await website.route("https://website.example.com/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><h1>Our homes</h1>${html}</body></html>`,
    }),
  );
  await website.goto("https://website.example.com/");
  await website.getByRole("button", { name: "Chat with us" }).click();
  await expect(website.getByText(/You are chatting with an AI assistant/)).toBeVisible();
  await website.getByLabel("I agree that my messages are stored to answer me.").check();
  await website.getByRole("button", { name: "Start chat" }).click();

  const say = async (text: string) => {
    await website.getByLabel("Type your message").fill(text);
    await website.getByRole("button", { name: "Send", exact: true }).click();
  };
  await say("What is my next payment?");
  await expect(website.getByText(/give me your phone number/)).toBeVisible({ timeout: 30_000 });
  await say(`My number is ${phone}`);
  await expect(website.getByText(/I have sent a 6-digit code/)).toBeVisible({ timeout: 30_000 });

  // The code arrives on the customer's phone (through the hub), never in the chat.
  let code = "";
  await expect(async () => {
    const text = lastMessageTo(phone) ?? "";
    code = /\b(\d{6})\b/.exec(text)?.[1] ?? "";
    expect(code).not.toBe("");
  }).toPass({ timeout: 45_000, intervals: [1_000] });
  await say(code);
  await expect(website.getByText(/upcoming payment|next payment:/i)).toBeVisible({
    timeout: 30_000,
  });
  await website.close();

  // The conversation shows the verified customer and the payment tool call.
  await page.goto("/advisor");
  await page.getByRole("link", { name: "Imran Widget Buyer" }).click();
  await expect(page.getByText("get_next_payment").first()).toBeVisible();
});

test("a customer asks for a person and the team member takes over", async ({ page }) => {
  test.setTimeout(150_000);
  await ownerWithCompany(page, "AdvisorHandover");
  await connectSimulated(page);
  await turnOnAdvisor(page, { WhatsApp: "AI replies" }, false);

  const phone = `+91 ${fakeMobile()}`;
  const buyer = "Farhan Handover Buyer";
  await customerSays(page, phone, buyer, "I want to talk to a real person please");
  // The customer is told honestly what happens next.
  await outboxShows(page, /passed your conversation to our team/);

  // The team sees the handover with its reason and summary, and the AI stays silent.
  await page.goto("/inbox");
  await page.getByRole("button", { name: new RegExp(buyer) }).click();
  const panel = page.getByTestId("inbox-advisor");
  await expect(panel.getByText("Person answering")).toBeVisible();
  await expect(panel.getByText(/Handed to a person: Customer asked for a person/)).toBeVisible();

  const reply = "Hi, this is Asha from the sales team. How can I help?";
  await page.getByLabel("Reply").fill(reply);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await outboxShows(page, reply);

  await customerSays(page, phone, buyer, "Show me 2 BHK flats");
  // Wait for the message to arrive, then check the AI did not answer it.
  await page.goto("/inbox");
  await page.getByRole("button", { name: new RegExp(buyer) }).click();
  await expect(page.getByTestId("thread")).toContainText("Show me 2 BHK flats", {
    timeout: 30_000,
  });
  await page.waitForTimeout(3_000);
  await page.goto("/dev/simulator");
  await expect(
    page.getByTestId("sim-outbox").getByText(/Here are homes|could not find/),
  ).toHaveCount(0);

  // Give it back to the AI.
  await page.goto("/inbox");
  await page.getByRole("button", { name: new RegExp(buyer) }).click();
  await page
    .getByTestId("inbox-advisor")
    .getByRole("button", { name: "Give back to the AI" })
    .click();
  await expect(page.getByText("The AI advisor answers again.")).toBeVisible();
  await expect(page.getByTestId("inbox-advisor").getByText("AI answering")).toBeVisible();
});

test("an admin approves an AI draft before it is sent", async ({ page }) => {
  test.setTimeout(150_000);
  await ownerWithCompany(page, "AdvisorDraft");
  await connectSimulated(page);
  await projectWithUnits(page, "Hill View (Test)");
  await turnOnAdvisor(page, { WhatsApp: "AI drafts" }, false);

  const buyer = "Leela Draft Buyer";
  await customerSays(page, `+91 ${fakeMobile()}`, buyer, "Show me 2 BHK flats");

  // The draft waits in the inbox; nothing has been sent yet.
  await expect(async () => {
    await page.goto("/inbox");
    await page.getByRole("button", { name: new RegExp(buyer) }).click();
    await expect(
      page.getByTestId("inbox-advisor").getByRole("button", { name: "Approve and send" }),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000, intervals: [1_000] });
  await page.goto("/dev/simulator");
  await expect(page.getByTestId("sim-outbox").getByText(/Here are homes that match/)).toHaveCount(
    0,
  );

  await page.goto("/inbox");
  await page.getByRole("button", { name: new RegExp(buyer) }).click();
  await page.getByTestId("inbox-advisor").getByRole("button", { name: "Approve and send" }).click();
  await outboxShows(page, /Here are homes that match/);
  await expect(
    page
      .getByTestId("sim-outbox")
      .getByText(/Hill View/)
      .first(),
  ).toBeVisible();
});
