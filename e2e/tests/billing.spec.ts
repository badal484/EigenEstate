import { expect, test } from "@playwright/test";
import { newPerson, setNewCompanyTrial, signUp } from "../helpers.ts";

/**
 * Pay before access (ADR 0075): with no free trial, a new company chooses a plan and pays before
 * anything else opens; the plan starts once the (test) payment is confirmed.
 */
test("a new company must choose a plan and pay before it can use the product", async ({ page }) => {
  const owner = newPerson("Payer");
  const company = `Payer Realty ${Date.now().toString(36)}`;
  await setNewCompanyTrial(false);
  try {
    await signUp(page, owner);
    await page.getByLabel("Company name").fill(company);
    await page.getByLabel("City").fill("Pune");
    await page.getByRole("button", { name: "Create company" }).click();
    // Straight to the plans, before the rest of the setup.
    await expect(page.getByRole("heading", { name: "Choose a plan" })).toBeVisible();
  } finally {
    await setNewCompanyTrial(true);
  }
  await expect(page.getByText(/Choose a plan and pay to start using Eigen Estate/)).toBeVisible();

  // Every other page sends the owner back to the plans.
  await page.goto("/contacts");
  await expect(page).toHaveURL(/\/billing\/plans$/);
  // ...and the menu shows only billing and the account, not pages that would bounce back.
  const menu = page.getByRole("navigation", { name: "Main navigation" });
  await expect(menu.getByRole("link", { name: "Billing" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Contacts" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Talk to the advisor" })).toHaveCount(0);

  await page.getByRole("button", { name: "Choose Growth" }).click();
  await expect(page).toHaveURL(/\/billing\/pay\//);
  const payPage = page.url();
  await page.getByRole("link", { name: "Open the payment page" }).click();
  await page.getByRole("button", { name: "Pay (test)" }).click();
  await expect(page.getByText(/Test payment sent/)).toBeVisible();

  // The worker processes the verified webhook; then the plan starts and everything opens.
  await page.goto(payPage);
  await expect(page.getByText("Paid. Your plan has started and everything is open.")).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("link", { name: "Continue setting up" }).click();
  await expect(page.getByLabel("Main language")).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: /^Welcome, / })).toBeVisible();
  await page.goto("/contacts");
  await expect(page).toHaveURL(/\/contacts$/);
});
