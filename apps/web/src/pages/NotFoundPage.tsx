import { Link } from "react-router";
import { useTranslation } from "react-i18next";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <h1 className="text-2xl font-semibold">{t("notFound.title")}</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-400">{t("notFound.body")}</p>
      <Link to="/" className="mt-6 inline-block text-brand-700 underline dark:text-brand-500">
        {t("notFound.back")}
      </Link>
    </div>
  );
}
