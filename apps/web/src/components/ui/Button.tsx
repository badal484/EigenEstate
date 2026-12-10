import { type ButtonHTMLAttributes, forwardRef } from "react";
import { BrandLoader } from "@eigen/ui";
import { cn } from "../../lib/cn.ts";

export type ButtonVariant = "primary" | "secondary" | "brand" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner, disables the button and tells screen readers it is busy. */
  loading?: boolean;
  /** Uses the Eigen Estate BrandLoader inline mark instead of a generic spinner (for slow >1s actions). */
  brandLoader?: boolean;
}

const variants: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:opacity-90 border border-transparent",
  secondary: "border border-border-control bg-surface-100 text-ink hover:bg-surface-200",
  brand: "bg-brand-marigold text-on-marigold hover:opacity-90 border border-transparent",
  ghost: "text-ink hover:bg-surface-300 border border-transparent",
  danger: "border border-danger bg-surface-100 text-danger hover:bg-danger-soft",
};

const sizes: Record<ButtonSize, string> = {
  sm: "min-h-control-md md:min-h-control-sm px-space-3 caption",
  md: "min-h-control-md px-space-4 body-strong",
  lg: "min-h-control-lg px-space-5 body-strong",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    brandLoader = false,
    disabled,
    className,
    children,
    type = "button",
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-space-2 rounded-pill whitespace-nowrap transition-colors duration-150 cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        "disabled:cursor-not-allowed disabled:opacity-40",
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading &&
        (brandLoader ? (
          <BrandLoader variant="inline" size="sm" decorative />
        ) : (
          <span
            aria-hidden="true"
            className="size-4 animate-spin rounded-pill border-2 border-current border-t-transparent"
          />
        ))}
      {children}
    </button>
  );
});
