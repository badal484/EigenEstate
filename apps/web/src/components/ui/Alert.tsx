import type { ReactNode } from "react";
import { cn } from "../../lib/cn.ts";

const tones = {
  info: "border-border bg-surface-200 text-ink",
  success: "border-success/30 bg-success-soft text-success",
  warning: "border-warning/30 bg-warning-soft text-warning",
  error: "border-danger/30 bg-danger-soft text-danger",
};

/** A message box. Errors are announced immediately to screen readers. */
export function Alert({
  tone = "info",
  children,
  className,
  "data-testid": testId,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div
      data-testid={testId}
      role={tone === "error" ? "alert" : "status"}
      className={cn("rounded-lg border px-space-4 py-space-3 body", tones[tone], className)}
    >
      {children}
    </div>
  );
}
