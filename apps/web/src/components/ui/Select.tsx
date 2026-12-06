import { forwardRef, type SelectHTMLAttributes, useId } from "react";
import { cn } from "../../lib/cn.ts";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hint?: string;
  error?: string;
  options: Array<{ value: string; label: string }>;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, hint, error, options, id, className, ...rest },
  ref,
) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  return (
    <div className="flex flex-col gap-space-1">
      <label htmlFor={selectId} className="body-strong text-ink">
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        className={cn(
          "h-control-md rounded-md border bg-surface-100 px-space-3 body text-ink",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
          "disabled:opacity-40 disabled:cursor-not-allowed",
          error ? "border-danger" : "border-border-control",
          className,
        )}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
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
