import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import type { Permission } from "@eigen/shared";
import { createBrowserRouter, createMemoryRouter, RouterProvider } from "react-router";
import { AppLayout } from "./components/layout/AppLayout.tsx";
import { AuthLayout } from "./components/layout/AuthLayout.tsx";
import {
  GuestOnly,
  RequireAuth,
  RequireCompany,
  RequirePlatformAdmin,
} from "./components/layout/Guards.tsx";
import { ToastProvider } from "./components/ui/Toast.tsx";
import { createQueryClient } from "./lib/query-client.ts";
import { SessionProvider } from "./lib/session.tsx";
import { ThemeProvider } from "./lib/theme.tsx";
import { ProfilePage } from "./pages/account/ProfilePage.tsx";
import { SessionsPage } from "./pages/account/SessionsPage.tsx";
import { TwoStepSetupPage } from "./pages/account/TwoStepSetupPage.tsx";
import { FakeGooglePage } from "./pages/auth/FakeGooglePage.tsx";
import { InvitePage } from "./pages/auth/InvitePage.tsx";
import { LoginPage } from "./pages/auth/LoginPage.tsx";
import { SignupPage } from "./pages/auth/SignupPage.tsx";
import { TwoStepPage } from "./pages/auth/TwoStepPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { DevUiPage } from "./pages/DevUiPage.tsx";
import { NotFoundPage } from "./pages/NotFoundPage.tsx";
import { OnboardingPage } from "./pages/OnboardingPage.tsx";
import { PlatformCompanyPage } from "./pages/platform/PlatformPages.tsx";
import { TodayPage } from "./pages/platform/TodayPage.tsx";
import { AuditLogPage } from "./pages/settings/AuditLogPage.tsx";
import { CompanySettingsPage } from "./pages/settings/CompanySettingsPage.tsx";
import { PrivacyPage } from "./pages/settings/PrivacyPage.tsx";
import { SecuritySettingsPage } from "./pages/settings/SecuritySettingsPage.tsx";
import { TeamPage } from "./pages/TeamPage.tsx";
import { BookingsPage } from "./pages/crm/BookingsPage.tsx";
import { ContactDetailPage } from "./pages/crm/ContactDetailPage.tsx";
import { ContactsPage } from "./pages/crm/ContactsPage.tsx";
import { CrmSettingsPage } from "./pages/crm/CrmSettingsPage.tsx";
import { DataPage, SearchPage } from "./pages/crm/DataPage.tsx";
import { DealDetailPage } from "./pages/crm/DealDetailPage.tsx";
import { DealsPage } from "./pages/crm/DealsPage.tsx";
import { EnquiryDetailPage } from "./pages/crm/EnquiryDetailPage.tsx";
import { ListingsPage } from "./pages/crm/ListingsPage.tsx";
import { PartnerPortalPage, PartnersPage } from "./pages/crm/PartnersPage.tsx";
import { ProjectDetailPage } from "./pages/crm/ProjectDetailPage.tsx";
import { ProjectsPage } from "./pages/crm/ProjectsPage.tsx";
import { SiteVisitsPage } from "./pages/crm/SiteVisitsPage.tsx";
import { TasksPage } from "./pages/crm/TasksPage.tsx";
import { UnitDetailPage } from "./pages/crm/UnitDetailPage.tsx";
import { UnsubscribePage } from "./pages/auth/UnsubscribePage.tsx";
import { ChannelsPage } from "./pages/notify/ChannelsPage.tsx";
import { InboxPage } from "./pages/notify/InboxPage.tsx";
import { MessageDetailPage, MessagesPage } from "./pages/notify/MessagesPage.tsx";
import { NotificationsPage } from "./pages/notify/NotificationsPage.tsx";
import { SimulatorPage } from "./pages/notify/SimulatorPage.tsx";
import { TemplateDetailPage, TemplatesPage } from "./pages/notify/TemplatesPage.tsx";
import { AdvisorDashboardPage } from "./pages/advisor/AdvisorDashboardPage.tsx";
import { AdvisorSessionPage } from "./pages/advisor/AdvisorSessionPage.tsx";
import { AdvisorSettingsPage } from "./pages/advisor/AdvisorSettingsPage.tsx";
import { KnowledgePage } from "./pages/advisor/KnowledgePage.tsx";
import { PlaygroundPage } from "./pages/advisor/PlaygroundPage.tsx";
import { CallDetailPage } from "./pages/voice/CallDetailPage.tsx";
import { AudiencesPage } from "./pages/campaigns/AudiencesPage.tsx";
import { CampaignDetailPage } from "./pages/campaigns/CampaignDetailPage.tsx";
import { CampaignEditPage } from "./pages/campaigns/CampaignEditPage.tsx";
import { CampaignsPage } from "./pages/campaigns/CampaignsPage.tsx";
import { JourneyEditPage } from "./pages/campaigns/JourneyEditPage.tsx";
import { JourneysPage } from "./pages/campaigns/JourneysPage.tsx";
import { OutboundSettingsPage } from "./pages/campaigns/OutboundSettingsPage.tsx";
import { DeadlinesPage } from "./pages/documents/DeadlinesPage.tsx";
import { DocumentDetailPage } from "./pages/documents/DocumentDetailPage.tsx";
import { DocumentSettingsPage } from "./pages/documents/DocumentSettingsPage.tsx";
import { DocumentsPage } from "./pages/documents/DocumentsPage.tsx";
import { CallsPage } from "./pages/voice/CallsPage.tsx";
import {
  BillingDetailsPage,
  BillingPage,
  FakePayPage,
  InvoiceDetailPage,
  InvoicesPage,
  PayPage,
  PlansPage,
  UsagePage,
  WalletPage,
} from "./pages/billing/BillingPages.tsx";
import { PlatformBillingPage } from "./pages/platform/PlatformBillingPage.tsx";
import {
  PlatformHelpPage,
  PlatformIncidentPage,
  PlatformSupportPage,
  PlatformTicketPage,
} from "./pages/platform/PlatformSupportPages.tsx";
import { SystemHealthPage } from "./pages/platform/SystemHealthPage.tsx";
import { TranslationReviewPage } from "./pages/platform/TranslationReviewPage.tsx";
import { VoiceLabPage } from "./pages/platform/VoiceLabPage.tsx";
import { ReportsPage } from "./pages/reports/ReportsPage.tsx";
import {
  ServiceDetailPage,
  ServiceListPage,
  ServiceSettingsPage,
} from "./pages/service/ServicePages.tsx";
import { NewTicketPage, TicketDetailPage, TicketsPage } from "./pages/support/SupportPages.tsx";
import { PhoneNumbersPage } from "./pages/voice/PhoneNumbersPage.tsx";
import { TalkPage } from "./pages/voice/TalkPage.tsx";
import { VoiceHealthPage } from "./pages/voice/VoiceHealthPage.tsx";
import { VoiceQualityPage } from "./pages/voice/VoiceQualityPage.tsx";
import { VoiceSettingsPage } from "./pages/voice/VoiceSettingsPage.tsx";

const guarded = (permission: Permission, element: ReactElement) => (
  <RequireCompany permission={permission}>{element}</RequireCompany>
);

/** CRM screens. Each checks a permission; the API and the database check again. */
const crmRoutes = [
  { path: "contacts", element: guarded("crm.contacts.view", <ContactsPage />) },
  { path: "contacts/:id", element: guarded("crm.contacts.view", <ContactDetailPage />) },
  { path: "enquiries/:id", element: guarded("crm.contacts.view", <EnquiryDetailPage />) },
  { path: "deals", element: guarded("crm.deals.view", <DealsPage />) },
  { path: "deals/:id", element: guarded("crm.deals.view", <DealDetailPage />) },
  { path: "tasks", element: guarded("crm.contacts.view", <TasksPage />) },
  { path: "visits", element: guarded("crm.contacts.view", <SiteVisitsPage />) },
  { path: "projects", element: guarded("properties.view", <ProjectsPage />) },
  { path: "projects/:id", element: guarded("properties.view", <ProjectDetailPage />) },
  { path: "units/:id", element: guarded("properties.view", <UnitDetailPage />) },
  { path: "listings", element: guarded("properties.view", <ListingsPage />) },
  { path: "bookings", element: guarded("crm.deals.view", <BookingsPage />) },
  { path: "partners", element: guarded("partners.view", <PartnersPage />) },
  { path: "partner-portal", element: guarded("leads.register", <PartnerPortalPage />) },
  { path: "data", element: <DataPage /> },
  { path: "search", element: <SearchPage /> },
  { path: "settings/crm", element: <CrmSettingsPage /> },
];

/** Notification hub screens. The simulator exists only in development builds. */
const notifyRoutes = [
  { path: "notifications", element: <NotificationsPage /> },
  { path: "inbox", element: guarded("inbox.view", <InboxPage />) },
  { path: "messages", element: guarded("messages.view", <MessagesPage />) },
  { path: "messages/:id", element: guarded("messages.view", <MessageDetailPage />) },
  { path: "settings/templates", element: guarded("messages.view", <TemplatesPage />) },
  { path: "settings/templates/:id", element: guarded("messages.view", <TemplateDetailPage />) },
  { path: "settings/channels", element: guarded("channels.manage", <ChannelsPage />) },
  ...(import.meta.env.DEV
    ? [{ path: "dev/simulator", element: guarded("channels.manage", <SimulatorPage />) }]
    : []),
];

/** AI advisor screens (Prompt 5). */
const advisorRoutes = [
  { path: "advisor", element: guarded("inbox.view", <AdvisorDashboardPage />) },
  { path: "advisor/sessions/:id", element: guarded("inbox.view", <AdvisorSessionPage />) },
  { path: "advisor/knowledge", element: guarded("advisor.knowledge.manage", <KnowledgePage />) },
  { path: "advisor/playground", element: guarded("advisor.playground", <PlaygroundPage />) },
  { path: "settings/advisor", element: guarded("advisor.dashboard.view", <AdvisorSettingsPage />) },
];

/** Voice advisor screens (Prompt 6). */
const voiceRoutes = [
  { path: "voice/calls", element: guarded("voice.calls.view", <CallsPage />) },
  { path: "voice/calls/:id", element: guarded("voice.calls.view", <CallDetailPage />) },
  { path: "voice/talk", element: guarded("voice.test", <TalkPage />) },
  { path: "voice/health", element: guarded("voice.calls.view", <VoiceHealthPage />) },
  { path: "voice/quality", element: guarded("voice.calls.view", <VoiceQualityPage />) },
  { path: "settings/voice", element: guarded("voice.manage", <VoiceSettingsPage />) },
  { path: "settings/voice/numbers", element: guarded("voice.manage", <PhoneNumbersPage />) },
];

/** Campaigns, audiences, journeys and outbound settings (Prompt 7). */
const documentRoutes = [
  { path: "documents", element: guarded("documents.view", <DocumentsPage />) },
  { path: "documents/:id", element: guarded("documents.view", <DocumentDetailPage />) },
  { path: "deadlines", element: guarded("documents.view", <DeadlinesPage />) },
  { path: "settings/documents", element: guarded("documents.view", <DocumentSettingsPage />) },
];

const campaignRoutes = [
  { path: "campaigns", element: guarded("campaigns.view", <CampaignsPage />) },
  { path: "campaigns/new", element: guarded("campaigns.manage", <CampaignEditPage />) },
  { path: "campaigns/audiences", element: guarded("campaigns.view", <AudiencesPage />) },
  { path: "campaigns/:id", element: guarded("campaigns.view", <CampaignDetailPage />) },
  { path: "campaigns/:id/edit", element: guarded("campaigns.manage", <CampaignEditPage />) },
  { path: "journeys", element: guarded("campaigns.view", <JourneysPage />) },
  { path: "journeys/new", element: guarded("journeys.manage", <JourneyEditPage />) },
  { path: "journeys/:id", element: guarded("campaigns.view", <JourneyEditPage />) },
  { path: "settings/outbound", element: guarded("campaigns.view", <OutboundSettingsPage />) },
];

/** Billing (Prompt 9): reading needs billing.view; the API checks billing.manage for changes. */
const billingRoutes = [
  { path: "billing", element: guarded("billing.view", <BillingPage />) },
  { path: "billing/plans", element: guarded("billing.view", <PlansPage />) },
  { path: "billing/usage", element: guarded("billing.view", <UsagePage />) },
  { path: "billing/wallet", element: guarded("billing.view", <WalletPage />) },
  { path: "billing/invoices", element: guarded("billing.view", <InvoicesPage />) },
  { path: "billing/invoices/:id", element: guarded("billing.view", <InvoiceDetailPage />) },
  { path: "billing/details", element: guarded("billing.view", <BillingDetailsPage />) },
  { path: "billing/pay/:id", element: guarded("billing.view", <PayPage />) },
  ...(import.meta.env.DEV
    ? [{ path: "billing/fake-pay/:linkId", element: guarded("billing.manage", <FakePayPage />) }]
    : []),
];

/** Support, service desk and reports (Prompt 10). The API and the database check again. */
const supportRoutes = [
  { path: "support", element: guarded("support.tickets.view", <TicketsPage />) },
  { path: "support/new", element: guarded("support.tickets.create", <NewTicketPage />) },
  { path: "support/:id", element: guarded("support.tickets.view", <TicketDetailPage />) },
  { path: "service", element: guarded("service_desk.view", <ServiceListPage />) },
  { path: "service/:id", element: guarded("service_desk.view", <ServiceDetailPage />) },
  { path: "settings/service", element: guarded("service_desk.view", <ServiceSettingsPage />) },
  { path: "reports", element: guarded("reports.view", <ReportsPage />) },
];

export const routes = [
  {
    element: <AuthLayout />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: "/login", element: <LoginPage /> },
          { path: "/signup", element: <SignupPage /> },
        ],
      },
      // These work whether or not someone is signed in.
      { path: "/two-step", element: <TwoStepPage /> },
      // Development and tests only: the FAKE Google account chooser (refuses when Google is real).
      { path: "/fake-google", element: <FakeGooglePage /> },
      { path: "/invite", element: <InvitePage /> },
      { path: "/unsubscribe", element: <UnsubscribePage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        path: "/",
        element: <AppLayout />,
        children: [
          { index: true, element: <HomePage /> },
          { path: "onboarding", element: <OnboardingPage /> },
          { path: "account", element: <ProfilePage /> },
          { path: "account/sessions", element: <SessionsPage /> },
          { path: "account/two-step", element: <TwoStepSetupPage /> },
          ...(import.meta.env.DEV ? [{ path: "dev/ui", element: <DevUiPage /> }] : []),
          {
            element: <RequireCompany />,
            children: [
              {
                path: "team",
                element: (
                  <RequireCompany permission="team.view">
                    <TeamPage />
                  </RequireCompany>
                ),
              },
              ...crmRoutes,
              ...notifyRoutes,
              ...advisorRoutes,
              ...voiceRoutes,
              ...campaignRoutes,
              ...documentRoutes,
              ...billingRoutes,
              ...supportRoutes,
              { path: "settings/company", element: <CompanySettingsPage /> },
              {
                path: "settings/security",
                element: (
                  <RequireCompany permission="settings.security.view">
                    <SecuritySettingsPage />
                  </RequireCompany>
                ),
              },
              {
                path: "settings/audit",
                element: (
                  <RequireCompany permission="audit.view">
                    <AuditLogPage />
                  </RequireCompany>
                ),
              },
              {
                path: "settings/privacy",
                element: (
                  <RequireCompany permission="privacy.view">
                    <PrivacyPage />
                  </RequireCompany>
                ),
              },
            ],
          },
          {
            path: "platform",
            element: <RequirePlatformAdmin />,
            children: [
              { index: true, element: <TodayPage /> },
              { path: "companies/:id", element: <PlatformCompanyPage /> },
              { path: "billing", element: <PlatformBillingPage /> },
              { path: "support", element: <PlatformSupportPage /> },
              { path: "support/:id", element: <PlatformTicketPage /> },
              { path: "help", element: <PlatformHelpPage /> },
              { path: "incident", element: <PlatformIncidentPage /> },
              { path: "system-health", element: <SystemHealthPage /> },
              { path: "translations", element: <TranslationReviewPage /> },
              { path: "voice-lab", element: <VoiceLabPage /> },
            ],
          },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

export function App({
  initialPath,
  queryClient,
}: {
  initialPath?: string;
  queryClient?: QueryClient;
}) {
  const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || undefined;
  const router = initialPath
    ? createMemoryRouter(routes, { initialEntries: [initialPath] })
    : createBrowserRouter(routes, { basename });
  const client = queryClient ?? createQueryClient();
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ToastProvider>
          <SessionProvider>
            <RouterProvider router={router} />
          </SessionProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
