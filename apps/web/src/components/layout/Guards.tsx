import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import type { Permission } from "@eigen/shared";
import { useSession } from "../../lib/session.tsx";
import { Alert } from "../ui/Alert.tsx";
import { PageHeader, Spinner } from "../ui/States.tsx";

/**
 * Signed-in area. Sends people to the right place first:
 * not signed in → login; code pending → two-step page; two-step required → setup page.
 */
export function RequireAuth() {
  const { session, loading } = useSession();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (!session) {
    const next = location.pathname + location.search;
    return (
      <Navigate to={`/login${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`} replace />
    );
  }
  if (session.twoStepPending) return <Navigate to="/two-step" replace />;
  if (session.twoStepSetupRequired && location.pathname !== "/account/two-step") {
    return <Navigate to="/account/two-step" replace />;
  }
  return <Outlet />;
}

/** Company pages: needs an active, usable company and (optionally) a permission. */
export function RequireCompany({
  permission,
  children,
}: {
  permission?: Permission;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { session, can } = useSession();
  const location = useLocation();
  const org = session?.activeOrganization;
  const membership = session?.memberships.find((m) => m.organizationId === org?.id);
  if (!org) {
    // Staff with no company of their own start in the staff pages, not company setup.
    return <Navigate to={session?.user.isPlatformAdmin ? "/platform" : "/onboarding"} replace />;
  }
  if (org.status !== "ACTIVE") {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <PageHeader title={t("suspended.title")} />
        <Alert tone="warning">{t("suspended.body", { company: org.name })}</Alert>
      </div>
    );
  }
  if (membership?.status !== "ACTIVE") {
    return (
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <PageHeader title={t("deactivated.title")} />
        <Alert tone="warning">{t("deactivated.body", { company: org.name })}</Alert>
      </div>
    );
  }
  // No plan paid for yet (ADR 0075): only billing opens until the first payment is confirmed.
  if (org.awaitingPayment && !location.pathname.startsWith("/billing")) {
    if (can("billing.manage")) return <Navigate to="/billing/plans" replace />;
    return (
      <Alert tone="warning">
        {t("billing.banner.awaitingPaymentMember", { company: org.name })}
      </Alert>
    );
  }
  if (permission && !can(permission)) {
    return <Alert tone="error">{t("errors.noPermission")}</Alert>;
  }
  return children ?? <Outlet />;
}

export function RequirePlatformAdmin() {
  const { session } = useSession();
  if (!session?.user.isPlatformAdmin) return <Navigate to="/" replace />;
  return <Outlet />;
}

/** Public sign-in pages: a signed-in person goes straight to the app. */
/**
 * Where to go after signing in: the "?next=" page if it is a page of this app, else home.
 * Only the guards redirect after a sign-in; pages must not also call navigate(), because two
 * redirects at once can cancel each other and leave an empty page.
 */
export function safeNext(search: string): string {
  const next = new URLSearchParams(search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
    ? next
    : "/";
}

export function GuestOnly() {
  const { session, loading } = useSession();
  const location = useLocation();
  if (loading) return <Spinner />;
  if (session && !session.twoStepPending) {
    return <Navigate to={safeNext(location.search)} replace />;
  }
  return <Outlet />;
}
