/**
 * The voice advisor in the browser, in text mode (the e2e servers have no LiveKit or speech
 * keys) with the FAKE (rule-based) model: an owner talks to the advisor as one of their
 * contacts in Hindi, finds a 2 BHK and books the first visit slot; the call record then shows
 * the transcript with its checks, and the summary written by the after-call job. The visit is
 * not saved: test calls never write to the CRM.
 */
import { expect, type Page, test } from "@playwright/test";
import { projectWithUnits, turnOnAdvisor } from "../advisor-helpers.ts";
import { fakeMobile } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

async function say(page: Page, text: string) {
  await page.getByLabel("What you say").fill(text);
  await page.getByRole("button", { name: "Say it" }).click();
  await expect(page.getByLabel("What you say")).toHaveValue("");
}

test(
  "Talk to the advisor (text mode) books a site visit; the call shows transcript and summary",
  { tag: "@smoke" },
  async ({ page }) => {
    test.setTimeout(180_000);
    await ownerWithCompany(page, "Voice");
    await projectWithUnits(page, "Palm Meadows (Test)");
    await turnOnAdvisor(page, {});
    // Calls take only the requirement unless the company lets the AI talk about homes (ADR
    // 0079); this test is about property talk, so it turns that on as a company would.
    await page.goto("/settings/voice");
    await page.getByLabel("The AI may talk about projects, prices and homes on calls").check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Voice settings saved.")).toBeVisible();
    const buyer = "Meera Voice Buyer";
    await page.goto("/contacts");
    await page.getByRole("button", { name: "+ Add a contact" }).click();
    await page.getByLabel("Name", { exact: true }).fill(buyer);
    await page.getByLabel("Phone").fill(fakeMobile());
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: buyer, level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Talk to the advisor" }).click();
    await expect(page.getByRole("heading", { name: "Talk to the advisor" })).toBeVisible();
    await expect(page.getByText(/nothing is sent to customers/)).toBeVisible();
    await page.getByLabel("Talk as contact (optional)").fill("Meera");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("button", { name: new RegExp(buyer) }).click();
    await page.getByRole("button", { name: "Start the call" }).click();
    const transcript = page.getByTestId("talk-transcript");
    // The opening line greets the caller (it no longer announces the AI, ADR 0079).
    await expect(transcript.getByText(/नमस्ते|Hi|Hello/).first()).toBeVisible();

    await say(page, "मुझे 80 लाख के अंदर 2BHK फ्लैट चाहिए");
    await expect(transcript.getByText(/Palm Meadows/).first()).toBeVisible({ timeout: 30_000 });
    await expect(transcript.getByText("search_properties").first()).toBeVisible();

    await say(page, "2BHK की साइट विज़िट का पहला स्लॉट बुक करो");
    await expect(transcript.getByText("schedule_site_visit").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(transcript.getByText(/साइट विज़िट/).last()).toBeVisible();

    await page.getByRole("button", { name: "End call" }).click();
    await expect(page.getByText("The call has ended.")).toBeVisible();
    await page.getByRole("link", { name: "Open the call record" }).click();

    // The call record: test call notice, transcript with checked lines, then the summary.
    await expect(page.getByText(/Test call: tools read real data/)).toBeVisible();
    const lines = page.getByTestId("call-transcript");
    await expect(lines.getByText(/Palm Meadows/).first()).toBeVisible();
    await expect(lines.getByText("schedule_site_visit").first()).toBeVisible();
    await expect(async () => {
      await page.reload();
      await expect(page.getByText("The summary is being written…")).toHaveCount(0, {
        timeout: 2_000,
      });
      await expect(page.getByText("Next step:")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000] });
    await expect(page.getByText("Site visit booked").first()).toBeVisible();

    // The call is listed as a browser test; the visit was not saved to the CRM.
    await page.goto("/voice/calls");
    await expect(page.getByRole("row").nth(1)).toContainText("Browser test");
    await page.goto("/visits");
    await expect(page.getByText(buyer)).toHaveCount(0);
  },
);
