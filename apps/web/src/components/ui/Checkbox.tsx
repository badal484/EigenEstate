import { forwardRef, type InputHTMLAttributes, type ReactNode, useId } from "react";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="flex items-start gap-space-2">
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        className="mt-0.5 size-4 rounded-sm border-border-control accent-primary focus-visible:outline-2 focus-visible:outline-focus-ring cursor-pointer"
        {...rest}
      />
      <label htmlFor={inputId} className="body text-ink cursor-pointer">
        {label}
      </label>
    </div>
  );
});
