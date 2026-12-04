import { forwardRef, type InputHTMLAttributes, useId } from "react";
import { cn } from "../../lib/cn.ts";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Visible label (already translated). Always required for accessibility. */
  label: string;
  /** Help text shown under the field. */
  hint?: string;
  /** Error text; marks the field invalid for screen readers. */
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-sm font-medium">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        className={cn(
          "h-10 rounded-md border bg-white px-3 text-sm dark:bg-slate-900",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-600",
          error ? "border-red-600" : "border-slate-300 dark:border-slate-700",
          className,
        )}
        {...rest}
      />
      {hint && (
        <p id={hintId} className="text-xs text-slate-600 dark:text-slate-400">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
});
