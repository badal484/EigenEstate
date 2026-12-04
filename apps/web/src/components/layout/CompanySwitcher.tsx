import { useId } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api.ts";
import { useErrorText } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../ui/Toast.tsx";

/** Switches the active company (only shown when the person has more than one). */
export function CompanySwitcher() {
  const { t } = useTranslation();
  const id = useId();
  const { session, refresh } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  if (!session || session.memberships.length < 2) {
    return session?.activeOrganization ? (
      <span className="hidden truncate text-sm font-medium sm:inline">
        {session.activeOrganization.name}
      </span>
    ) : null;
  }
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t("header.company")}
      </label>
      <select
        id={id}
        value={session.activeOrganization?.id ?? ""}
        onChange={async (e) => {
          try {
            await api.post("/account/active-organization", { organizationId: e.target.value });
            await refresh();
            navigate("/");
          } catch (error) {
            toast.show(errorText(error), "error");
          }
        }}
        className="h-9 max-w-48 rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-700 dark:bg-slate-900"
      >
        {session.memberships.map((m) => (
          <option key={m.organizationId} value={m.organizationId}>
            {m.organizationName}
            {m.organizationStatus !== "ACTIVE" ? ` (${t("header.suspended")})` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}
