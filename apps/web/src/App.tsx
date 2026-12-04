import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { SessionProvider } from "./lib/session.tsx";
import { ThemeProvider } from "./lib/theme.tsx";
import { ProfilePage } from "./pages/account/ProfilePage.tsx";
import { SessionsPage } from "./pages/account/SessionsPage.tsx";
import { TwoStepSetupPage } from "./pages/account/TwoStepSetupPage.tsx";
import { ForgotPasswordPage } from "./pages/auth/ForgotPasswordPage.tsx";
import { InvitePage } from "./pages/auth/InvitePage.tsx";
import { LoginPage } from "./pages/auth/LoginPage.tsx";
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage.tsx";
import { SignupPage } from "./pages/auth/SignupPage.tsx";
import { TwoStepPage } from "./pages/auth/TwoStepPage.tsx";
import { VerifyEmailPage } from "./pages/auth/VerifyEmailPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { NotFoundPage } from "./pages/NotFoundPage.tsx";
import { OnboardingPage } from "./pages/OnboardingPage.tsx";
import { PlatformCompanyPage, PlatformHomePage } from "./pages/platform/PlatformPages.tsx";
import { AuditLogPage } from "./pages/settings/AuditLogPage.tsx";
import { CompanySettingsPage } from "./pages/settings/CompanySettingsPage.tsx";
import { PrivacyPage } from "./pages/settings/PrivacyPage.tsx";
import { SecuritySettingsPage } from "./pages/settings/SecuritySettingsPage.tsx";
import { TeamPage } from "./pages/TeamPage.tsx";

export const routes = [
  {
    element: <AuthLayout />,
    children: [
      {
        element: <GuestOnly />,
        children: [
          { path: "/login", element: <LoginPage /> },
          { path: "/signup", element: <SignupPage /> },
          { path: "/forgot-password", element: <ForgotPasswordPage /> },
        ],
      },
      // These work whether or not someone is signed in.
      { path: "/two-step", element: <TwoStepPage /> },
      { path: "/reset-password", element: <ResetPasswordPage /> },
      { path: "/verify-email", element: <VerifyEmailPage /> },
      { path: "/invite", element: <InvitePage /> },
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
              { index: true, element: <PlatformHomePage /> },
              { path: "companies/:id", element: <PlatformCompanyPage /> },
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
  const router = initialPath
    ? createMemoryRouter(routes, { initialEntries: [initialPath] })
    : createBrowserRouter(routes);
  const client =
    queryClient ?? new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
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
