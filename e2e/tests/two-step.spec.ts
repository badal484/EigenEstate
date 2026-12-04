import { expect, test } from "@playwright/test";
import { logIn, logOut, newPerson, setUpTwoStep, signUp, totp } from "../helpers.ts";

test("two-step login: set up with the QR key, then log in with a code and with a recovery code", async ({
  page,
}) => {
  const person = newPerson("Twostep");
  await signUp(page, person);
  const secret = await setUpTwoStep(page);
  const codes = (await page.getByTestId("recovery-codes").innerText()).match(
    /[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/g,
  )!;
  expect(codes).toHaveLength(10);
  await page.goto("/account/two-step");
  await expect(page.getByText("Two-step login is on.")).toBeVisible();
  await logOut(page);

  // Password alone is not enough.
  await logIn(page, person.email);
  await expect(page.getByRole("heading", { name: "Two-step login" })).toBeVisible();
  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Two-step login" })).toBeVisible();

  // A wrong code is refused.
  await page.getByLabel("Code").fill("000000");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  // The next code from the app works (the one used at setup cannot be reused).
  await page.getByLabel("Code").fill(totp(secret, 1));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await logOut(page);

  // A recovery code works once.
  await logIn(page, person.email);
  await page.getByLabel("Code").fill(codes[0]!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await logOut(page);
  await logIn(page, person.email);
  await page.getByLabel("Code").fill(codes[0]!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
});
