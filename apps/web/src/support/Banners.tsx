import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { ALERT_TITLES } from "@eigen/shared";
import { Card } from "../components/ui/index.ts";
import { currentLocale } from "../i18n/index.ts";
import { useSession } from "../lib/session.tsx";
import { useAlerts, useIncident } from "./api.ts";

/** The incident banner staff set when something is wrong for many companies. */
export function IncidentBanner() {
  const { t } = useTranslation();
  const { session } = useSession();
  const q = useIncident();
  const incident = session ? q.data?.incident : null;
  if (!incident) return null;
  const tone =
    incident.severity === "SERIOUS"
      ? "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100"
      : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100";
  return (
    <div role="status" className={`px-4 py-2 text-center text-sm ${tone}`}>
      <strong>{t("support.incident.label")}: </strong>
      {incident.message}
    </div>
  );
}

/** Problems the health job found, each with a fix link (only those the person can fix). */
export function AlertsCard() {
  const { t } = useTranslation();
  const { session } = useSession();
  const q = useAlerts(Boolean(session?.activeOrganization));
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const hi = currentLocale() === "hi";
  return (
    <Card title={t("support.alerts.title")}>
      <ul className="flex flex-col gap-2">
        {items.map((a) => (
          <li
            key={a.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800"
          >
            <span>
              <span
                className={
                  a.severity === "SERIOUS"
                    ? "font-semibold text-red-700 dark:text-red-300"
                    : "font-medium"
                }
              >
                {hi ? ALERT_TITLES[a.kind].hi : ALERT_TITLES[a.kind].en}
              </span>
              {a.occurrences > 1 && (
                <span className="ml-2 text-xs text-slate-500">
                  {t("support.alerts.seen", { count: a.occurrences })}
                </span>
              )}
            </span>
            <Link
              to={a.fixLink}
              className="font-medium text-brand-700 underline dark:text-brand-400"
            >
              {t("support.alerts.fix")}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
