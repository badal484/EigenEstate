import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROLE_PERMISSIONS } from "@eigen/shared";
import { App } from "../../App.tsx";
import { initI18n } from "../../i18n/index.ts";
import { fakeApi, sessionFor, unauthenticated } from "../../test/fake-api.ts";

const renderApp = (path: string) =>
  render(
    <App
      initialPath={path}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    />,
  );

afterEach(async () => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  await initI18n({ lng: "en" });
});

const owner = sessionFor({ permissions: [...ROLE_PERMISSIONS.OWNER] });
const agent = sessionFor({ role: "AGENT", permissions: [...ROLE_PERMISSIONS.AGENT] });
const id = "55555555-5555-4555-8555-555555555555";
const message = {
  id,
  direction: "OUTBOUND",
  recipientType: "CONTACT",
  contactId: "44444444-4444-4444-8444-444444444444",
  contactName: "Ravi Kumar",
  userId: null,
  purpose: "MARKETING",
  priority: "NORMAL",
  templateKey: "new_project_launch",
  channel: null,
  locale: "hi",
  languageFallbackFrom: null,
  status: "BLOCKED",
  reasons: [{ channel: "WHATSAPP", reason: "NO_CONSENT" }],
  toAddress: null,
  preview: null,
  costEstimateMinor: "0",
  currency: "INR",
  scheduledFor: null,
  createdAt: "2026-12-07T05:30:00.000Z",
  sentAt: null,
  deliveredAt: null,
  readAt: null,
  failedAt: null,
};
const notifications = { status: 200, body: { items: [], unread: 0 } };

describe("notification hub screens", () => {
  it("the message log shows why a message was blocked, in Hindi", async () => {
    // The app's screens are English only (ADR 0064); the Hindi file is still checked here.
    await initI18n({ lng: "hi" });
    fakeApi({
      "GET /auth/session": {
        status: 200,
        body: sessionFor({ permissions: [...ROLE_PERMISSIONS.OWNER], user: { locale: "hi" } }),
      },
      "GET /notifications": notifications,
      [`GET /messages/${id}`]: {
        status: 200,
        body: {
          ...message,
          subject: null,
          bodyText: null,
          bodyHtml: null,
          contentDeleted: false,
          hasSecret: false,
          provider: null,
          providerMessageId: null,
          attempts: 0,
          conversationId: null,
          dealId: null,
          siteVisitId: null,
          enquiryId: null,
          mediaType: null,
          hasMedia: false,
          history: [
            {
              status: "BLOCKED",
              detail: "WHATSAPP: NO_CONSENT",
              source: "hub",
              applied: true,
              occurredAt: message.createdAt,
            },
          ],
        },
      },
    });
    renderApp(`/messages/${id}`);
    expect(await screen.findAllByText("रोका गया")).not.toHaveLength(0);
    expect(screen.getByTestId("reasons")).toHaveTextContent("WhatsApp");
  });

  it("the bell shows the unread count", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: owner },
      "GET /notifications": {
        status: 200,
        body: {
          items: [
            {
              id,
              kind: "LEAD_ASSIGNED",
              title: "New lead: Ravi",
              body: null,
              link: "/contacts",
              read: false,
              createdAt: message.createdAt,
            },
          ],
          unread: 1,
        },
      },
      "GET /messages": { status: 200, body: { items: [message], total: 1 } },
    });
    renderApp("/messages");
    expect(await screen.findByTestId("bell-count")).toHaveTextContent("1");
    await userEvent.click(screen.getByRole("button", { name: /Notifications \(1 unread\)/ }));
    expect(await screen.findByText("New lead: Ravi")).toBeInTheDocument();
  });

  it("channel settings never show secrets, only their last characters", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: owner },
      "GET /notifications": notifications,
      "GET /channels": {
        status: 200,
        body: [
          {
            id,
            channel: "EMAIL",
            provider: "SMTP",
            name: "Office mail",
            status: "ACTIVE",
            settings: {
              host: "smtp.example.com",
              port: 587,
              fromEmail: "sales@example.com",
              fromName: "Sales",
            },
            secretHints: { password: "••••9876" },
            circuitState: "CLOSED",
            pausedUntil: null,
            lastError: null,
            lastErrorAt: null,
            qualityRating: null,
            webhookUrl: "http://localhost:4000/api/v1/public/webhooks/email/x",
            createdAt: message.createdAt,
          },
        ],
      },
      "GET /messaging/settings": {
        status: 200,
        body: { allowUrgentInQuietHours: false, retentionDays: 180, fallbackEnabled: true },
      },
    });
    renderApp("/settings/channels");
    expect(await screen.findByText("••••9876")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect WhatsApp" })).toBeInTheDocument();
  });

  it("agents cannot open channel settings and do not see them in the menu", async () => {
    fakeApi({
      "GET /auth/session": { status: 200, body: agent },
      "GET /notifications": notifications,
      "GET /inbox/conversations": { status: 200, body: { items: [], total: 0 } },
    });
    renderApp("/inbox");
    expect(await screen.findByText("No conversations.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Channels" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Inbox" })).toBeInTheDocument();
  });

  it("the unsubscribe page works without logging in", async () => {
    window.history.replaceState(null, "", "/unsubscribe?t=abc.def-token");
    const calls = fakeApi({
      "GET /auth/session": unauthenticated,
      "GET /public/unsubscribe": {
        status: 200,
        body: { companyName: "Asha Realty", email: "r•••@example.com", unsubscribed: false },
      },
      "POST /public/unsubscribe": {
        status: 200,
        body: { companyName: "Asha Realty", email: "r•••@example.com", unsubscribed: true },
      },
    });
    renderApp("/unsubscribe?t=abc.def-token");
    await userEvent.click(await screen.findByRole("button", { name: "Yes, stop them" }));
    expect(await screen.findByText(/will not send you marketing emails/)).toBeInTheDocument();
    expect(
      calls.some((c) => c.method === "POST" && c.path.startsWith("/public/unsubscribe?t=")),
    ).toBe(true);
  });
});
