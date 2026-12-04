import { useTranslation } from "react-i18next";
import { useTheme } from "../../lib/theme.tsx";
import { Button } from "../ui/Button.tsx";

export function ThemeToggle() {
  const { t } = useTranslation();
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? t("header.theme.toLight") : t("header.theme.toDark");
  return (
    <Button variant="ghost" size="sm" onClick={toggle} aria-label={label} title={label}>
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
    </Button>
  );
}
