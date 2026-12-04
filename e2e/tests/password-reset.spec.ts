import { expect, test } from "@playwright/test";
import { linkFromEmail, logIn, logOut, newPerson, PASSWORD, signUp } from "../helpers.ts";

test("forgot password: email link, new password, old password stops working", async ({ page }) => {
  const person = newPerson("Reset");
  await signUp(page, person);
  await logOut(page);

  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email address").fill(person.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If an account exists for this email/)).toBeVisible();

  const link = await linkFromEmail(person.email, /Reset your password/, "/reset-password#token=");
  await page.goto(link);
  // The token is taken out of the address bar.
  await expect(page).toHaveURL(/\/reset-password$/);
  const newPassword = "Monsoon-Terrace-Garden-77";
  await page.getByLabel("New password").fill(newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Your password has been changed. You can log in now.")).toBeVisible();

  // The same link cannot be used twice (load another page first so the link opens afresh).
  await page.goto("/login");
  await page.goto(link);
  await page.getByLabel("New password").fill("Another-Fresh-Password-99");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  await logIn(page, person.email, PASSWORD);
  await expect(page.getByRole("alert")).toContainText("Incorrect email or password");
  await logIn(page, person.email, newPassword);
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
});
