import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { fakeMobile } from "../crm-helpers.ts";
import { REPO_ROOT } from "../env.ts";
import { ownerWithCompany } from "../helpers.ts";

/**
 * Documents in the browser, with the fake scanner, reader and model the worker uses outside
 * production: upload on a deal, review the quoted values, the deadline that follows, Ask with
 * quotes, brokerage by hand and an evidence pack that verifies.
 */

const FIXTURES = join(REPO_ROOT, "fixtures", "documents");

/** Reloads until the check passes (the worker reads documents in the background). */
async function eventually(page: Page, check: () => Promise<void>, timeout = 45_000) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout, intervals: [1_000, 2_000] });
}

async function dealWithBuyer(page: Page, buyer: string, title: string) {
  await page.goto("/contacts");
  await page.getByRole("button", { name: "+ Add a contact" }).click();
  await page.getByLabel("Name", { exact: true }).fill(buyer);
  await page.getByLabel("Phone").fill(fakeMobile());
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByRole("heading", { name: buyer, level: 1 })).toBeVisible();
  await page.goto("/deals");
  await page.getByRole("button", { name: "+ Add a deal" }).click();
  await page.getByLabel("Main buyer").fill(buyer.split(" ")[0]!);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page
    .getByRole("list", { name: "Matching contacts" })
    .getByRole("button", { name: new RegExp(buyer) })
    .click();
  await page.getByLabel("Deal", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Save deal" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

/** Uploads a fixture on the current deal page and opens it once it has been read. */
async function uploadOnDeal(page: Page, file: string) {
  await page.getByLabel("Add documents").first().setInputFiles(join(FIXTURES, file));
  await expect(page.getByText("1 document received")).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(file) });
  await eventually(page, async () => {
    await expect(row.getByText("Ready")).toBeVisible({ timeout: 2_000 });
  });
  await row.getByRole("link", { name: file }).click();
  await expect(page.getByRole("heading", { name: file, level: 1 })).toBeVisible();
}

test("a demand letter on a deal: review its values, its deadline follows, then close it", async ({
  page,
}) => {
  await ownerWithCompany(page, "DocsOwner");
  await dealWithBuyer(page, "Meera Specimen Shah", "Meera · demand letter");
  await uploadOnDeal(page, "03-demand-letter-en.pdf");

  // Clicking a value shows its quote on the page; accept every proposed value.
  await page.getByText("Due date", { exact: true }).click();
  await expect(page.locator("mark")).toBeVisible();
  const accept = page.getByRole("button", { name: "Accept" });
  while ((await accept.count()) > 0) {
    const before = await accept.count();
    await accept.first().click();
    await expect(accept).toHaveCount(before - 1);
  }

  // The confirmed due date is now a deadline (20 May 2027, more than a week away).
  await page.goto("/deadlines");
  await page.getByRole("button", { name: "Later" }).click();
  const row = page.getByRole("row", { name: /Demand letter payment due/ });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Close" }).click();
  await row.getByLabel("Note").fill("Buyer paid at the site office");
  await row.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Deadline closed.")).toBeVisible();
  await page.getByRole("button", { name: "Finished" }).click();
  await expect(page.getByRole("row", { name: /Demand letter payment due/ })).toBeVisible();
});

test("Ask answers from the agreement with the exact quote and page", async ({ page }) => {
  await ownerWithCompany(page, "AskOwner");
  await dealWithBuyer(page, "Ravi Specimen Rao", "Ravi · agreement");
  await uploadOnDeal(page, "01-agreement-for-sale-en.pdf");
  const ask = page.getByRole("region", { name: "Ask the documents" });
  await ask.getByLabel("Your question").fill("When is possession promised?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.locator("blockquote").first()).toContainText(/possession/i);
  // A quote from this document is shown highlighted on its page.
  await ask
    .getByRole("button", { name: /Show on page \d+/ })
    .first()
    .click();
  await expect(page.locator("mark")).toContainText(/possession/i);
  // A follow-up keeps the conversation.
  await ask.getByLabel("Your question").fill("and what if it is late?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(ask.getByTestId("ask-turn")).toHaveCount(2);
});

test("brokerage waits for a booking; the evidence pack verifies", async ({ page }) => {
  await ownerWithCompany(page, "BrokerOwner");
  await dealWithBuyer(page, "Kiran Specimen Iyer", "Kiran · partner deal");
  await uploadOnDeal(page, "07-channel-partner-agreement-en.pdf");
  await page.goBack();

  const brokerage = page.getByRole("region", { name: "Brokerage" });
  await brokerage.getByRole("button", { name: "+ Set terms by hand" }).click();
  await brokerage.getByLabel("Rate (%)").fill("2");
  await brokerage.getByLabel("Why").fill("Agreed with the developer by email (fictional)");
  await brokerage.getByRole("button", { name: "Save terms" }).click();
  // Brokerage belongs to a booking; the invoiceable path is covered by the integration tests.
  await expect(
    page.getByText("Brokerage can be set once the deal has an active booking."),
  ).toBeVisible();

  const pack = page.getByRole("region", { name: "Evidence pack" });
  const download = page.waitForEvent("download");
  await pack.getByRole("button", { name: "Download evidence pack" }).click();
  const zip = readFileSync(await (await download).path());

  // The pack checks out with the server (signature and every file).
  const verdict = await page.evaluate(async (bytes: number[]) => {
    const csrf = (await (await fetch("/api/v1/auth/csrf")).json()) as { csrfToken: string };
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)]), "pack.zip");
    const res = await fetch("/api/v1/documents/evidence-pack/verify", {
      method: "POST",
      headers: { "x-csrf-token": csrf.csrfToken },
      body: form,
    });
    return res.json() as Promise<{ ok: boolean; files: number | null }>;
  }, Array.from(zip));
  expect(verdict.ok).toBe(true);
  expect(verdict.files).toBeGreaterThan(0);
});
