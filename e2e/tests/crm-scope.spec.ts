import { expect, test } from "@playwright/test";
import { fakeMobile, inviteMember } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

test(
  "an agent cannot see another agent's contact",
  { tag: "@smoke" },
  async ({ page, browser }) => {
    test.setTimeout(150_000);
    const { company } = await ownerWithCompany(page, "Scope");
    const one = await inviteMember(page, browser, company, "Agent", "AgentOne");
    const two = await inviteMember(page, browser, company, "Agent", "AgentTwo");

    // Agent one adds a contact; it is theirs.
    const name = "Nikhil Private Buyer";
    await one.page.goto("/contacts");
    await one.page.getByRole("button", { name: "+ Add a contact" }).click();
    await one.page.getByLabel("Name", { exact: true }).fill(name);
    await one.page.getByLabel("Phone").fill(fakeMobile());
    await one.page.getByRole("button", { name: "Save contact" }).click();
    await expect(one.page.getByRole("heading", { name, level: 1 })).toBeVisible();
    const contactUrl = one.page.url();

    // Agent two does not see it in the list or by opening its address.
    await two.page.goto("/contacts");
    await expect(two.page.getByText("No contacts yet.")).toBeVisible();
    await expect(two.page.getByRole("link", { name })).toHaveCount(0);
    await two.page.goto(contactUrl);
    await expect(two.page.getByRole("alert")).toBeVisible();
    await expect(two.page.getByRole("heading", { name })).toHaveCount(0);
    await expect(two.page.getByText(name)).toHaveCount(0);

    // The owner sees it.
    await page.goto("/contacts");
    await expect(page.getByRole("link", { name })).toBeVisible();

    await one.context.close();
    await two.context.close();
  },
);
