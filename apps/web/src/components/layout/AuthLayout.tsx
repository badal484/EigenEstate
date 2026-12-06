import { Link, Outlet } from "react-router";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../lib/theme.tsx";
import { LanguageSwitcher } from "./LanguageSwitcher.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

/** Calm split layout for sign-in, sign-up, and onboarding pages. */
export function AuthLayout() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const lockupSrc =
    theme === "dark"
      ? "/brand/eigen-estate-lockup-white.png"
      : "/brand/eigen-estate-lockup-black.png";
  const markSrc =
    theme === "dark" ? "/brand/eigen-estate-mark-white.png" : "/brand/eigen-estate-mark-black.png";

  return (
    <div className="min-h-screen bg-surface-0 text-ink lg:grid lg:grid-cols-2">
      <div className="flex min-h-screen flex-col">
        <header className="flex h-14 items-center justify-between gap-space-3 px-space-6">
          <Link
            to="/login"
            className="flex items-center rounded-md focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            <img src={lockupSrc} alt={t("app.name")} className="h-7 w-auto" />
          </Link>
          <div className="flex items-center gap-space-2">
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>
        <main id="main" className="flex flex-1 items-center justify-center px-space-4 py-space-8">
          <div className="w-full max-w-md rounded-lg border border-border bg-surface-100 p-space-6 shadow-1">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Calm brand-peach to brand-sand glow with official mark (desktop only) */}
      <div
        aria-hidden="true"
        className="hidden lg:flex items-center justify-center border-l border-border bg-gradient-to-br from-brand-peach/45 via-brand-sand/50 to-surface-0 p-space-12"
      >
        <img src={markSrc} alt="" className="h-24 w-auto opacity-90" />
      </div>
    </div>
  );
}

/** Heading used at the top of each sign-in page. */
export function AuthHeading({ title, intro }: { title: string; intro?: string }) {
  return (
    <div className="mb-space-5">
      <h1 className="heading-2 text-ink">{title}</h1>
      {intro && <p className="mt-1 body text-ink-muted">{intro}</p>}
    </div>
  );
}
