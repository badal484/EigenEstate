import { useTranslation } from "react-i18next";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../../lib/theme.tsx";
import { Button } from "../ui/Button.tsx";

export function ThemeToggle() {
  const { t } = useTranslation();
  const { theme, toggle } = useTheme();
  const label = theme === "dark" ? t("header.theme.toLight") : t("header.theme.toDark");
  return (
    <Button variant="ghost" size="sm" onClick={toggle} aria-label={label} title={label}>
      {theme === "dark" ? (
        <Sun className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      )}
    </Button>
  );
}
