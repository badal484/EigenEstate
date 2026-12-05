import { expect, test, type Page } from "@playwright/test";
import { fakeMobile, inviteMember, openCrmSettings } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

async function addEmpanelledFirm(page: Page, name: string) {
  await page.goto("/partners");
  await page.getByRole("button", { name: "+ Add a partner firm" }).click();
  await page.getByLabel("Firm name").fill(name);
  await page.getByLabel("Empanelment").selectOption({ label: "Empanelled" });
  await page.getByRole("button", { name: "Save firm" }).click();
  await expect(page.getByText(name).first()).toBeVisible();
}

async function register(partner: Page, name: string, phone: string) {
  await partner.goto("/partner-portal");
  await partner.getByLabel("Name", { exact: true }).fill(name);
  await partner.getByLabel("Phone").fill(phone);
  await partner.getByLabel("How the customer agreed to be contacted").fill("Agreed at our office");
  await partner.getByRole("button", { name: "Register" }).click();
  return partner.getByTestId("registration-result");
}

test("a channel partner registers a customer and a second partner is turned away", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const { company } = await ownerWithCompany(page, "Builder");
  await addEmpanelledFirm(page, "First Partners (Test)");
  await addEmpanelledFirm(page, "Second Partners (Test)");
  const first = await inviteMember(page, browser, company, "Channel partner", "PartnerOne");
  const second = await inviteMember(page, browser, company, "Channel partner", "PartnerTwo");

  // The owner links each partner login to its firm.
  await openCrmSettings(page, "Teams");
  await page
    .getByLabel(`Partner firm of ${first.person.name}`)
    .selectOption({ label: "First Partners (Test)" });
  await expect(page.getByText("Saved.").first()).toBeVisible();
  await page
    .getByLabel(`Partner firm of ${second.person.name}`)
    .selectOption({ label: "Second Partners (Test)" });
  await expect(
    page.getByLabel(`Partner firm of ${second.person.name}`).locator("option:checked"),
  ).toHaveText("Second Partners (Test)");

  // The first partner registers a customer and gets protection.
  const phone = fakeMobile();
  await first.page.reload();
  const accepted = await register(first.page, "Kavya Registered Buyer", phone);
  await expect(accepted.getByText(/^Registered\. Protected until /)).toBeVisible();
  const registered = first.page.getByRole("table", { name: "Registered customers" });
  await expect(registered.getByRole("link", { name: "Open contact" })).toHaveCount(1);

  // The second partner tries the same phone number: refused, without saying who has it.
  await second.page.reload();
  const refused = await register(second.page, "Kavya Again", phone);
  await expect(refused.getByText("This customer cannot be registered right now.")).toBeVisible();
  await expect(second.page.getByText("First Partners (Test)")).toHaveCount(0);
  await expect(second.page.getByText("No registrations yet.")).toBeVisible();

  // A partner does not see the company-wide partner list.
  const nav = second.page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "My partner portal" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Channel partners" })).toHaveCount(0);

  await first.context.close();
  await second.context.close();
});
