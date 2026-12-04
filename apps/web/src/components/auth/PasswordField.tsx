import { useId } from "react";
import { useTranslation } from "react-i18next";
import { checkPassword, passwordStrength, type PasswordProblem } from "@eigen/shared";
import { cn } from "../../lib/cn.ts";
import { Input } from "../ui/Input.tsx";

const BAR = ["bg-red-600", "bg-red-500", "bg-amber-500", "bg-brand-500", "bg-brand-700"];

/**
 * New-password field with a strength meter. The browser checks length and personal
 * details as you type; the server also checks the list of common passwords.
 */
export function PasswordField({
  value,
  onChange,
  email,
  name,
  serverProblems,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  email?: string;
  name?: string;
  serverProblems?: PasswordProblem[];
  label?: string;
}) {
  const { t } = useTranslation();
  const meterId = useId();
  const strength = value ? passwordStrength(value) : 0;
  const problems = value
    ? [...new Set([...checkPassword(value, { email, name }), ...(serverProblems ?? [])])]
    : (serverProblems ?? []);
  const strengthLabel = t(`password.strength.${strength}`);
  return (
    <div className="flex flex-col gap-2">
      <Input
        label={label ?? t("password.label")}
        type="password"
        autoComplete="new-password"
        required
        minLength={10}
        maxLength={128}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        hint={t("password.hint")}
        error={
          problems.length ? problems.map((p) => t(`password.problems.${p}`)).join(" ") : undefined
        }
        aria-describedby={meterId}
      />
      <div id={meterId} className="flex items-center gap-2" aria-live="polite">
        <div className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={cn(
                "flex-1 rounded",
                value && i < Math.max(strength, 1)
                  ? BAR[strength]
                  : "bg-slate-200 dark:bg-slate-700",
              )}
            />
          ))}
        </div>
        <span className="w-28 text-xs text-slate-600 dark:text-slate-400">
          {value ? t("password.strengthLabel", { level: strengthLabel }) : ""}
        </span>
      </div>
    </div>
  );
}
