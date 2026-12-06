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
    <div className="flex flex-col gap-space-1">
      <label htmlFor={inputId} className="body-strong text-ink">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        className={cn(
          "h-control-md rounded-md border bg-surface-100 px-space-3 body text-ink placeholder:text-ink-muted",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          "disabled:opacity-40 disabled:cursor-not-allowed",
          error ? "border-danger" : "border-border-control",
          className,
        )}
        {...rest}
      />
      {hint && (
        <p id={hintId} className="caption text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="caption text-danger">
          {error}
        </p>
      )}
    </div>
  );
});
