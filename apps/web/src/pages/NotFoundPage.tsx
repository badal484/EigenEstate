import { Link } from "react-router";
import { useTranslation } from "react-i18next";

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <h1 className="text-2xl font-semibold">{t("notFound.title")}</h1>
      <p className="mt-2 text-ink-muted ">{t("notFound.body")}</p>
      <Link to="/" className="mt-6 inline-block text-brand-marigold underline ">
        {t("notFound.back")}
      </Link>
    </div>
  );
}
