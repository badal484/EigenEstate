import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { Building2, ChevronDown } from "lucide-react";
import { BrandLoader } from "@eigen/ui";
import { api } from "../../lib/api.ts";
import { useErrorText } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../ui/Toast.tsx";

/** Company-switcher dropdown in the top bar. */
export function CompanySwitcher() {
  const { t } = useTranslation();
  const id = useId();
  const { session, refresh } = useSession();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);
  if (!session || session.memberships.length === 0) return null;
  const currentId = session.activeOrganization?.id ?? session.memberships[0]!.organizationId;
  return (
    <>
      {switching ? (
        <BrandLoader
          variant="screen"
          fullScreen
          delay={false}
          label={t("common.loadingWorkspace")}
        />
      ) : null}
      <div className="relative flex items-center">
        <label htmlFor={id} className="sr-only">
          {t("header.company")}
        </label>
        <Building2
          className="pointer-events-none absolute left-2.5 h-4 w-4 text-ink-muted"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <select
          id={id}
          value={currentId}
          disabled={switching}
          onChange={async (e) => {
            if (e.target.value === currentId) return;
            setSwitching(true);
            try {
              await api.post("/account/active-organization", { organizationId: e.target.value });
              await refresh();
              navigate("/");
            } catch (error) {
              toast.show(errorText(error), "error");
            } finally {
              setSwitching(false);
            }
          }}
          className="h-control-md md:h-control-sm max-w-48 appearance-none rounded-md border border-border-control bg-surface-100 pl-8 pr-7 body text-ink focus-visible:outline-2 focus-visible:outline-focus-ring cursor-pointer"
        >
          {session.memberships.map((m) => (
            <option key={m.organizationId} value={m.organizationId}>
              {m.organizationName}
              {m.organizationStatus !== "ACTIVE" ? ` (${t("header.suspended")})` : ""}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2 h-4 w-4 text-ink-muted"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </div>
    </>
  );
}
