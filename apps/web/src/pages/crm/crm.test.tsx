import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLE_PERMISSIONS } from "@eigen/shared";
import { App } from "../../App.tsx";
import { initI18n } from "../../i18n/index.ts";
import { fakeApi, healthy, organization, sessionFor } from "../../test/fake-api.ts";

const renderApp = (path: string) =>
  render(
    <App
      initialPath={path}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    />,
  );

afterEach(async () => {
  vi.unstubAllGlobals();
  await initI18n({ lng: "en" });
});

const ownerSession = sessionFor({ permissions: [...ROLE_PERMISSIONS.OWNER] });
const contactId = "44444444-4444-4444-8444-444444444444";
const contact = {
  id: contactId,
  name: "Ravi Kumar",
  primaryPhone: "+919000000001",
  primaryEmail: null,
  types: ["BUYER"],
  tags: [],
  city: "Pune",
  source: "WEBSITE_FORM",
  ownerUserId: null,
  ownerName: null,
  channelPartnerFirmId: null,
  optedOutAll: false,
  mergedIntoId: null,
  createdAt: "2026-12-01T05:00:00.000Z",
  phones: [{ id: "p1", e164: "+919000000001", label: null, isPrimary: true }],
  emails: [],
  preferredLocale: "hi",
  sourceDetail: null,
  notes: null,
  isNri: false,
  country: null,
  optedOutAt: null,
  mergedAt: null,
};
const empty = { status: 200, body: [] };
const emptyPage = { status: 200, body: { items: [], total: 0 } };

describe("CRM screens", () => {
  it("shows exactly which channels are allowed for a contact, and why not", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: ownerSession },
      [`GET /crm/contacts/${contactId}`]: { status: 200, body: contact },
      [`GET /crm/contacts/${contactId}/can-contact`]: {
        status: 200,
        body: { allowed: false, reason: "NO_CONSENT", channel: "CALL", purpose: "MARKETING" },
      },
      [`GET /crm/contacts/${contactId}/consents`]: empty,
      [`GET /crm/contacts/${contactId}/timeline`]: empty,
      "GET /crm/enquiries": emptyPage,
      "GET /crm/deals": emptyPage,
      "GET /crm/tasks": empty,
      "GET /team/members": empty,
    });
    renderApp(`/contacts/${contactId}`);
    expect(await screen.findByRole("heading", { name: "Ravi Kumar" })).toBeInTheDocument();
    const grid = await screen.findByTestId("consent-grid");
    expect(await within(grid).findAllByText("No permission recorded")).toHaveLength(8);
    expect(within(grid).getByRole("rowheader", { name: "WhatsApp" })).toBeInTheDocument();
  });

  it("warns about an existing contact with the same phone instead of creating a second one", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: ownerSession },
      "GET /crm/contacts": emptyPage,
      "GET /crm/contacts/duplicate-check": {
        status: 200,
        body: { duplicate: { contactId, visible: false, name: null } },
      },
      "GET /team/members": empty,
    });
    renderApp("/contacts");
    await userEvent.click(await screen.findByRole("button", { name: "+ Add a contact" }));
    await userEvent.type(screen.getByLabelText("Phone"), "9000000001");
    await userEvent.tab();
    expect(
      await screen.findByText(/already exists, but it is assigned to someone else/),
    ).toBeInTheDocument();
  });

  it("home page shows CRM counts and a working 'Add your first project' item", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: ownerSession },
      "GET /organization": {
        status: 200,
        body: {
          ...organization,
          checklist: organization.checklist.map((i) =>
            i.key === "add_project" ? { ...i, status: "TODO" } : i,
          ),
        },
      },
      "GET /health": healthy,
      "GET /crm/pipeline": empty,
      "GET /crm/home": {
        status: 200,
        body: {
          projects: 0,
          units: 0,
          availableUnits: 0,
          contacts: 3,
          openEnquiries: 2,
          openDeals: 1,
          tasksDueToday: 0,
          visitsToday: 0,
          activeHolds: 0,
          bookingsThisMonth: 0,
          newEnquiriesToday: 2,
          visitsThisWeek: 4,
          myOverdueTasks: 1,
          holdsExpiringSoon: 0,
          unassignedEnquiries: 0,
          recentActivity: [],
          dealsByStage: [],
        },
      },
    });
    renderApp("/");
    const counts = await screen.findByTestId("crm-counts");
    const visits = within(counts).getByTestId("stat-visitsThisWeek");
    expect(visits).toHaveTextContent("Site visits this week");
    expect(visits).toHaveTextContent("4");
    expect(visits).toHaveAttribute("href", "/visits");
    // Overdue tasks show under "Needs your attention", linking to the task list.
    expect(
      within(screen.getByTestId("needs-attention")).getByRole("link", {
        name: "1 of your tasks is overdue",
      }),
    ).toHaveAttribute("href", "/tasks");
    // The checklist shows the first open step; the rest on request.
    expect(
      screen.getAllByRole("link", { name: "Start" }).map((l) => l.getAttribute("href")),
    ).toEqual(["/projects"]);
    await userEvent.click(screen.getByRole("button", { name: "Show all steps" }));
    const starts = screen
      .getAllByRole("link", { name: "Start" })
      .map((l) => l.getAttribute("href"));
    expect(starts).toEqual(["/projects", "/documents"]);
  });

  it("home deal stages are shares of all open deals, with only one largest stage highlighted", async () => {
    const stage = (n: number, key: string, count: number) => ({
      stageId: `5a6b1c3e-0000-4000-8000-00000000000${n}`,
      key,
      name: { en: key },
      type: "OPEN",
      count,
    });
    fakeApi({
      "GET /auth/session": { status: 200, body: ownerSession },
      "GET /organization": { status: 200, body: organization },
      "GET /health": healthy,
      "GET /crm/pipeline": empty,
      "GET /crm/home": {
        status: 200,
        body: {
          projects: 1,
          units: 1,
          availableUnits: 1,
          contacts: 10,
          openEnquiries: 3,
          openDeals: 10,
          tasksDueToday: 0,
          visitsToday: 0,
          activeHolds: 0,
          bookingsThisMonth: 0,
          newEnquiriesToday: 0,
          visitsThisWeek: 0,
          myOverdueTasks: 0,
          holdsExpiringSoon: 0,
          unassignedEnquiries: 0,
          recentActivity: [
            {
              id: "6a6b1c3e-0000-4000-8000-000000000001",
              type: "MESSAGE_SENT",
              occurredAt: "2026-12-06T10:00:00.000Z",
              contactId: null,
              contactName: "Test Buyer",
              dealId: null,
            },
          ],
          // A tie between the first two stages: only the earlier one is highlighted.
          dealsByStage: [stage(1, "a", 4), stage(2, "b", 4), stage(3, "c", 2)],
        },
      },
    });
    renderApp("/");
    const list = await screen.findByTestId("deal-stages");
    const bars = [...list.querySelectorAll<HTMLElement>("li span[style]")];
    expect(bars.map((b) => b.style.width)).toEqual(["40%", "40%", "20%"]);
    expect(bars.map((b) => b.dataset.top ?? "")).toEqual(["true", "", ""]);
    expect(list).toHaveTextContent("40%");
    // Activity types show as words, never as codes.
    expect(screen.getByText("Message sent")).toBeInTheDocument();
    expect(screen.queryByText("MESSAGE_SENT")).not.toBeInTheDocument();
    expect(screen.getByText("Nothing needs your attention right now.")).toBeInTheDocument();
  });

  it("a payment plan can only be saved when the milestones add up to exactly 100%", async () => {
    const projectId = "55555555-5555-4555-8555-555555555555";
    fakeApi({
      "GET /auth/session": { status: 200, body: ownerSession },
      [`GET /crm/projects/${projectId}`]: {
        status: 200,
        body: {
          id: projectId,
          name: "Sunrise Heights",
          developerName: null,
          reraNumber: null,
          state: null,
          city: "Pune",
          locality: null,
          address: null,
          latitude: null,
          longitude: null,
          status: "UNDER_CONSTRUCTION",
          possessionDate: null,
          amenities: [],
          description: {},
          relationship: "OWN",
          mandateStart: null,
          mandateEnd: null,
          commissionTerms: null,
          unitCounts: {},
          createdAt: "2026-12-01T05:00:00.000Z",
        },
      },
      [`GET /crm/projects/${projectId}/towers`]: empty,
      [`GET /crm/projects/${projectId}/payment-plans`]: empty,
      "GET /crm/units": emptyPage,
    });
    renderApp(`/projects/${projectId}`);
    await userEvent.click(await screen.findByRole("button", { name: "Payment plans" }));
    await userEvent.click(await screen.findByRole("button", { name: "+ Add a payment plan" }));
    await userEvent.type(screen.getByLabelText("Plan name"), "Standard");
    await userEvent.type(screen.getByLabelText("Milestone"), "On booking");
    await userEvent.type(screen.getByLabelText("Percent"), "10");
    const save = screen.getByRole("button", { name: "Save payment plan" });
    expect(save).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Percent"));
    await userEvent.type(screen.getByLabelText("Percent"), "100");
    expect(save).toBeEnabled();
  });

  it("channel partners see their portal and not the company-wide partner list", async () => {
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({
          role: "CHANNEL_PARTNER",
          permissions: [...ROLE_PERMISSIONS.CHANNEL_PARTNER],
        }),
      },
      "GET /crm/home": { status: 500 },
      "GET /organization": { status: 200, body: organization },
      "GET /health": healthy,
    });
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "My partner portal" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Channel partners" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Import and export" })).not.toBeInTheDocument();
  });

  it("CRM screens are translated into Hindi", async () => {
    await initI18n({ lng: "hi" });
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.OWNER], user: { locale: "hi" } }),
      },
      "GET /crm/contacts": emptyPage,
      "GET /team/members": empty,
    });
    renderApp("/contacts");
    expect(await screen.findByRole("heading", { name: "संपर्क" })).toBeInTheDocument();
    expect(await screen.findByText("अभी कोई संपर्क नहीं।")).toBeInTheDocument();
  });
});
