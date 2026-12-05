/** Advisor set-up steps shared by the advisor and voice tests. */
import { expect, type Page } from "@playwright/test";
import { createProject } from "./crm-helpers.ts";

const UNITS_CSV = [
  "Tower,Unit,Floor,Type,Carpet area,Facing",
  "A,A-101,1,2 BHK,680,East",
  "A,A-102,1,3 BHK,950,North-East",
].join("\n");

/** A project with two units and a price list (680 sq ft x ₹9,500 = ₹64.6 lakh). */
export async function projectWithUnits(page: Page, name: string) {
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

export async function connectSimulated(page: Page) {
  await page.goto("/dev/simulator");
  await page.getByRole("button", { name: "Connect simulated channels" }).click();
  await expect(page.getByText("Simulated channels ready.")).toBeVisible();
}

/** Turns the advisor on for the given channels and opens visit booking for every project. */
export async function turnOnAdvisor(
  page: Page,
  modes: { WhatsApp?: string; "Website chat"?: string },
  slots = true,
) {
  await page.goto("/settings/advisor");
  for (const [label, mode] of Object.entries(modes)) {
    await page.getByLabel(label, { exact: true }).selectOption({ label: mode });
  }
  // Open all day, every day, so the tests do not depend on the time they run at (after
  // office hours the website chat shows the offline form instead).
  const hours = page.getByRole("region", { name: "Office hours" });
  for (const day of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
    await hours.getByLabel(day, { exact: true }).check();
  }
  await hours.getByLabel("From", { exact: true }).fill("00:00");
  await hours.getByLabel("Until", { exact: true }).fill("23:59");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();
  if (slots) {
    await page.getByLabel("Let the advisor book visits for this project").check();
    await page.getByRole("button", { name: "Save slots" }).click();
    await expect(page.getByText("Bookable", { exact: true })).toBeVisible();
  }
}
