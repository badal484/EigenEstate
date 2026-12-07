import { expect, test } from "@playwright/test";
import {
  chooseGoogleAccount,
  linkFromEmail,
  logOut,
  newPerson,
  ownerWithCompany,
} from "../helpers.ts";

test(
  "sign up with Google, create company, invite, accept in a second browser, change role, log out",
  { tag: "@smoke" },
  async ({ page, browser }) => {
    const { owner, company } = await ownerWithCompany(page, "Owner");
    await expect(page.getByText(`You are working in ${company}.`)).toBeVisible();

    // Invite a colleague as an Agent.
    const colleague = newPerson("Colleague");
    const ownerNav = page.getByRole("navigation", { name: "Main navigation" });
    const teamLink = ownerNav.getByRole("link", { name: "Team" });
    if (!(await teamLink.isVisible().catch(() => false))) {
      await ownerNav.getByRole("button", { name: "Company settings" }).click();
    }
    await teamLink.click();
    await expect(page.getByRole("heading", { name: "Team", level: 1 })).toBeVisible();
    const invite = page.getByRole("form", { name: "Invite someone" });
    await invite.getByLabel("Email address").fill(colleague.email);
    await invite.getByLabel("Role").selectOption({ label: "Agent" });
    await invite.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText(`Invitation sent to ${colleague.email}.`)).toBeVisible();
    await expect(page.getByRole("cell", { name: colleague.email })).toBeVisible();

    // The colleague opens the email link in another browser and signs up with Google.
    const link = await linkFromEmail(colleague.email, /invited you to join/, "/invite#token=");
    const other = await browser.newContext();
    const second = await other.newPage();
    await second.goto(link);
    await expect(second.getByRole("heading", { name: `Join ${company}` })).toBeVisible();
    await expect(second.getByText(/as Agent/)).toBeVisible();
    await second.getByRole("checkbox", { name: /I accept the Terms of Service/ }).check();
    await second.getByRole("button", { name: "Sign up with Google" }).click();
    await chooseGoogleAccount(second, colleague);
    await second.getByRole("button", { name: "Accept invitation" }).click();
    await expect(second.getByRole("heading", { name: `Welcome, ${colleague.name}` })).toBeVisible();
    // An agent does not see the admin pages.
    const nav = second.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);

    // The owner makes the colleague a Manager.
    await page.reload();
    const roleSelect = page.getByLabel(`Role of ${colleague.name}`);
    await expect(roleSelect).toBeVisible();
    await roleSelect.selectOption({ label: "Manager" });
    await expect(page.getByText("Role changed.")).toBeVisible();

    // The colleague sees the new role after reloading: managers may invite.
    await second.goto("/team");
    await expect(second.getByRole("button", { name: "Send invitation" })).toBeVisible();
    await other.close();

    // The change is in the audit log.
    await page.goto("/settings/audit");
    await expect(page.getByText("Changed a member's role").first()).toBeVisible();

    await logOut(page);
    await page.goto("/team");
    await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
    expect(owner.email).toContain("@example.com");
  },
);
