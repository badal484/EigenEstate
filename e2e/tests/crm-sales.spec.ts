import { expect, test } from "@playwright/test";
import { createProject, fakeMobile, inviteMember, openCrmSettings } from "../crm-helpers.ts";
import { ownerWithCompany } from "../helpers.ts";

const UNITS_CSV = [
  "Tower,Unit,Floor,Type,Carpet area,Facing",
  "A,A-101,1,2 BHK,680,East",
  "A,A-102,1,3 BHK,950,North-East",
  "A,A-201,2,2 BHK,680,East",
  "B,B-101,1,2 BHK,700,West",
  "B,B-102,1,3 BHK,960,North",
  "B,B-201,2,2 BHK,700,West",
].join("\n");

test(
  "project with towers and units by CSV, website lead, assign, site visit, hold, book, cancel",
  { tag: "@smoke" },
  async ({ page, browser }) => {
    test.setTimeout(180_000);
    const { company } = await ownerWithCompany(page, "Sales");
    const agent = await inviteMember(page, browser, company, "Agent", "Agent");

    // 1. A project, then its towers and units from a CSV file.
    const projectId = await createProject(page, "Lakeview Heights (Test)");
    await page.getByRole("link", { name: "Add many units from a CSV file" }).click();
    await expect(page).toHaveURL(new RegExp(`/data\\?kind=UNITS&projectId=${projectId}`));
    await page.getByLabel("File", { exact: true }).setInputFiles({
      name: "units.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(UNITS_CSV),
    });
    await page.getByRole("button", { name: "Upload and preview" }).click();
    await expect(page.getByText("units.csv: 6 rows.")).toBeVisible();
    await page.getByRole("button", { name: "Check rows only" }).click();
    await expect(page.getByText("6 rows are fine, 0 have problems.")).toBeVisible();
    await page.getByRole("button", { name: "Confirm import" }).click();
    const progress = page.getByTestId("import-progress");
    await expect(progress.getByText("Done")).toBeVisible({ timeout: 30_000 });
    await expect(progress.getByText("6 added, 0 updated, 0 skipped, 0 failed")).toBeVisible();

    // The towers were created from the file and the units appear in the colour-coded grid.
    await page.goto(`/projects/${projectId}`);
    await expect(page.getByRole("region", { name: "A" }).getByTestId("unit-grid")).toBeVisible();
    await expect(page.getByRole("region", { name: "B" }).getByTestId("unit-grid")).toBeVisible();
    const unitLink = page.getByRole("link", { name: "A-101, Available" });
    await expect(unitLink).toBeVisible();
    const unitId = (await unitLink.getAttribute("href"))!.split("/units/")[1]!;
    await expect(page.getByRole("link", { name: /, Available$/ })).toHaveCount(6);

    // A price list, so the unit has a price that can be frozen at booking.
    await page.getByRole("button", { name: "Price lists" }).click();
    await page.getByRole("button", { name: "+ Add a new price list version" }).click();
    await page.getByLabel("Effective from").fill("2026-01-01");
    await page.getByLabel("Base rate").fill("9500");
    await page.getByRole("button", { name: "Save price list" }).click();
    await expect(page.getByText("No price list yet.")).toHaveCount(0);

    // 2. A website form; a visitor sends an enquiry from the company's website.
    await openCrmSettings(page, "Website forms");
    await page.getByRole("button", { name: "+ Add a website form" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Main website");
    await page.getByLabel("Website domains").fill("website.example.com");
    await page
      .getByLabel("Consent text shown to visitors (English)")
      .fill("I agree to be contacted about my enquiry.");
    await page.getByRole("button", { name: "Create form" }).click();
    const formCard = page.getByRole("region", { name: "Main website" });
    await formCard.getByRole("button", { name: "Show HTML" }).click();
    const snippet = formCard.getByLabel("HTML to paste into your website");
    await expect(snippet).toHaveValue(/Send enquiry/);
    const html = await snippet.inputValue();

    const website = await page.context().newPage();
    // Here the API runs on this computer, and Chrome lets a public (https) website call a
    // local address only with permission. A real website calls the public API address.
    await page.context().grantPermissions(["local-network-access"], {
      origin: "https://website.example.com",
    });
    await website.route("https://website.example.com/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><body><h1>Contact us</h1>${html}</body></html>`,
      }),
    );
    await website.goto("https://website.example.com/contact");
    const buyer = "Meera Website Lead";
    await website.getByLabel("Your name").fill(buyer);
    await website.getByLabel("Mobile number").fill(fakeMobile());
    await website.getByLabel("What are you looking for? (optional)").fill("2 BHK near the lake");
    await website.getByLabel("I agree to be contacted about my enquiry.").check();
    await website.getByRole("button", { name: "Send enquiry" }).click();
    await expect(website.getByText("Thank you. We will contact you soon.")).toBeVisible();
    await website.close();

    // 3. The lead is in the CRM as a contact; the owner assigns it to the agent.
    await page.goto("/contacts");
    await page.getByRole("link", { name: buyer }).click();
    await expect(page.getByRole("heading", { name: buyer, level: 1 })).toBeVisible();
    await expect(page.getByText("Website form").first()).toBeVisible();
    await page.getByLabel("Assign to").selectOption({ label: agent.person.name });
    await page.getByLabel("Reason").fill("Handles website leads");
    await page.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(page.getByText("Assigned.")).toBeVisible();

    // The agent now sees the lead in their own contact list.
    await agent.page.goto("/contacts");
    await expect(agent.page.getByRole("link", { name: buyer })).toBeVisible();
    await agent.context.close();

    // 4. A deal for this buyer on unit A-101.
    await page.goto("/deals");
    await page.getByRole("button", { name: "+ Add a deal" }).click();
    await page.getByLabel("Main buyer").fill("Meera");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByRole("list", { name: "Matching contacts" })
      .getByRole("button", { name: new RegExp(buyer) })
      .click();
    await page.getByLabel("Deal", { exact: true }).fill("Meera · A-101");
    await page.getByLabel("Value").fill("7500000");
    await page.getByRole("button", { name: "Save deal" }).click();
    await expect(page.getByRole("heading", { name: "Meera · A-101", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "+ Edit deal" }).click();
    await page.getByLabel("Unit ID").fill(unitId);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("link", { name: /A-101/ }).first()).toBeVisible();

    // 5. Schedule a site visit and mark it done.
    await page.getByRole("button", { name: "+ Schedule a site visit" }).click();
    await page.getByRole("button", { name: "Schedule visit" }).click();
    await page.getByRole("button", { name: "Visit done" }).click();
    await page.getByLabel("Feedback").fill("Liked the east-facing balcony.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Visit updated.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Visit done" })).toHaveCount(0);

    // 6. Hold the unit, then book it.
    await page.getByRole("button", { name: "Put on hold" }).click();
    await expect(page.getByText("Unit put on hold.")).toBeVisible();
    await expect(page.getByText(/^until /)).toBeVisible();
    const bookForm = page.getByRole("form", { name: "Book this unit" });
    await bookForm.getByLabel("Booking amount").fill("200000");
    await bookForm.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText("This deal has a booking.")).toBeVisible();

    // Nobody else can hold or book a booked unit: the unit page says Booked.
    await page.goto(`/units/${unitId}`);
    await expect(page.getByText("Booked", { exact: true }).first()).toBeVisible();
    await page.goBack();

    // 7. Cancel the booking; the unit becomes available again.
    await page.getByRole("button", { name: "Cancel booking" }).click();
    const cancelForm = page.getByRole("form", { name: "Cancel booking" });
    await cancelForm.getByLabel("Reason for cancelling").fill("Buyer's loan was not approved.");
    await cancelForm.getByRole("button", { name: "Yes, cancel the booking" }).click();
    await expect(page.getByText("Booking cancelled.")).toBeVisible();
    await page.goto(`/units/${unitId}`);
    await expect(page.getByText("Available", { exact: true }).first()).toBeVisible();
  },
);
