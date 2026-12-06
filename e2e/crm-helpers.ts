import { randomInt } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import { chooseGoogleAccount, linkFromEmail, newPerson } from "./helpers.ts";

/** A clearly fictional Indian mobile number in the +91 90000 xxxxx range (typed without +91). */
export function fakeMobile(): string {
  return `90000${String(randomInt(0, 100_000)).padStart(5, "0")}`;
}

/** The owner invites someone with `role`; they accept in their own browser. */
export async function inviteMember(
  page: Page,
  browser: Browser,
  company: string,
  role: "Agent" | "Manager" | "Channel partner",
  label: string,
) {
  const person = newPerson(label);
  await page.goto("/team");
  const invite = page.getByRole("form", { name: "Invite someone" });
  await invite.getByLabel("Email address").fill(person.email);
  await invite.getByLabel("Role").selectOption({ label: role });
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(`Invitation sent to ${person.email}.`)).toBeVisible();

  const link = await linkFromEmail(person.email, /invited you to join/, "/invite#token=");
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByRole("heading", { name: `Join ${company}` })).toBeVisible();
  await other.getByRole("checkbox", { name: /I accept the Terms of Service/ }).check();
  await other.getByRole("button", { name: "Sign up with Google" }).click();
  await chooseGoogleAccount(other, person);
  await other.getByRole("button", { name: "Accept invitation" }).click();
  await expect(other.getByRole("heading", { name: `Welcome, ${person.name}` })).toBeVisible();
  return { person, context, page: other };
}

/** Creates a project from the Projects page and returns its id (from the URL). */
export async function createProject(page: Page, name: string): Promise<string> {
  await page.goto("/projects");
  await page.getByRole("button", { name: "+ Add a project" }).click();
  await page.getByLabel("Project name").fill(name);
  await page.getByLabel("City", { exact: true }).fill("Pune");
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  return page.url().split("/projects/")[1]!.split(/[?#]/)[0]!;
}

/** Opens a CRM settings tab. */
export async function openCrmSettings(page: Page, tab: string) {
  await page.goto("/settings/crm");
  await page.getByRole("button", { name: tab }).click();
}
