import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ownerWithCompany } from "../helpers.ts";

test("accessibility (axe): main screens have no critical or serious violations", async ({
  page,
}) => {
  // 1. Login page (unauthenticated)
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  const loginResults = await new AxeBuilder({ page }).analyze();
  const loginSerious = loginResults.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(loginSerious, JSON.stringify(loginSerious, null, 2)).toEqual([]);

  // 2. Authenticated main screens
  await ownerWithCompany(page, "A11y");
  const routes = [
    "/",
    "/contacts",
    "/deals",
    "/inbox",
    "/documents",
    "/billing",
    "/settings/privacy",
  ];
  for (const route of routes) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(serious, `${route}: ${JSON.stringify(serious, null, 2)}`).toEqual([]);
  }
});
