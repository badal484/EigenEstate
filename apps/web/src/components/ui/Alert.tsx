import type { ReactNode } from "react";
import { cn } from "../../lib/cn.ts";

const tones = {
  info: "border-slate-300 bg-slate-50 dark:border-slate-700 dark:bg-slate-900",
  success: "border-brand-600 bg-brand-50 text-brand-800 dark:bg-brand-800/20 dark:text-brand-100",
  warning: "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-100",
  error: "border-red-600 bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-200",
};

/** A message box. Errors are announced immediately to screen readers. */
export function Alert({
  tone = "info",
  children,
  className,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("rounded-md border-l-4 p-3 text-sm", tones[tone], className)}
    >
      {children}
    </div>
  );
}
