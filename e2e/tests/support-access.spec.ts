import { expect, test } from "@playwright/test";
import {
  createPlatformAdmin,
  logIn,
  newPerson,
  ownerWithCompany,
  setUpTwoStep,
} from "../helpers.ts";

test("support access: staff see company data only while the company allows it", async ({
  page,
  browser,
}) => {
  const { company } = await ownerWithCompany(page, "Support");

  // Platform admin, created from the command line, must set up two-step login first.
  const admin = newPerson("Staff");
  await createPlatformAdmin(admin);
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await logIn(staff, admin.email);
  await expect(staff.getByText("Two-step login is required for your account.")).toBeVisible();
  await setUpTwoStep(staff);

  // Find the company. Without a grant, the support view is refused.
  await staff.goto("/platform");
  await staff.getByLabel("Search by name or city").fill(company);
  await staff.getByRole("button", { name: "Search" }).click();
  await staff.getByRole("link", { name: company }).click();
  await staff.getByRole("button", { name: "Open support view" }).click();
  await expect(staff.getByText("This company has not allowed support access.")).toBeVisible();

  // The owner allows access for 2 hours.
  await page.goto("/settings/security");
  await expect(page.getByText("Support cannot see your data.")).toBeVisible();
  await page.getByLabel("Hours (max 72)").fill("2");
  await page.getByLabel("Reason").fill("Help with the team page");
  await page.getByRole("button", { name: "Allow access" }).click();
  await expect(page.getByText(/Support can view your data until/)).toBeVisible();
  // Every page now shows a banner.
  await page.goto("/");
  await expect(page.getByText(/support can view this company's data until/i)).toBeVisible();

  // Staff can now open the read-only view.
  await staff.reload();
  await staff.getByRole("button", { name: "Open support view" }).click();
  await expect(staff.getByText(/This view is recorded in the company's audit log/)).toBeVisible();
  await expect(
    staff.getByRole("table", { name: "Members" }).getByRole("cell", { name: "Support Tester" }),
  ).toBeVisible();

  // The owner ends access; staff are refused again.
  await page.goto("/settings/security");
  await page.getByRole("button", { name: "End access now" }).click();
  await expect(page.getByText("Support access ended.")).toBeVisible();
  await expect(page.getByText("Support cannot see your data.")).toBeVisible();
  await staff.reload();
  await staff.getByRole("button", { name: "Open support view" }).click();
  await expect(staff.getByText("This company has not allowed support access.")).toBeVisible();
  await staffContext.close();

  // The company's audit log shows the grant, the staff view and the revocation.
  await page.goto("/settings/audit");
  await expect(page.getByText("Allowed support access", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Viewed company data (support)").first()).toBeVisible();
  await expect(page.getByText("Ended support access", { exact: true }).first()).toBeVisible();
});
