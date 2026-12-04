import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SUPPORTED_LOCALES } from "@eigen/shared";
import { currentLocale } from "../../i18n/index.ts";
import { api } from "../../lib/api.ts";
import { useOptionalSession } from "../../lib/session.tsx";

/**
 * Language picker; each language is shown in its own script (हिन्दी, தமிழ், …).
 * When signed in, the choice is also saved to the person's profile.
 */
export function LanguageSwitcher() {
  const { t, i18n } = useTranslation();
  const id = useId();
  const sessionState = useOptionalSession();
  const signedIn = !!sessionState?.session;
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="sr-only">
        {t("header.language")}
      </label>
      <select
        id={id}
        value={currentLocale()}
        onChange={async (e) => {
          const locale = e.target.value;
          await i18n.changeLanguage(locale);
          if (signedIn) {
            await api.patch("/account/profile", { locale }).catch(() => undefined);
            await sessionState?.refresh();
          }
        }}
        className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-600 dark:border-slate-700 dark:bg-slate-900"
      >
        {SUPPORTED_LOCALES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {l.nativeName}
          </option>
        ))}
      </select>
    </div>
  );
}
