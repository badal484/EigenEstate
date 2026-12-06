import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "brand" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabledReason?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:opacity-90 border border-transparent",
  secondary: "bg-surface-100 text-ink border border-border-control hover:bg-surface-200",
  brand: "bg-brand-marigold text-on-marigold hover:opacity-90 border border-transparent",
  ghost: "bg-transparent text-ink hover:bg-surface-300 border border-transparent",
  danger: "bg-surface-100 text-danger border border-danger hover:bg-danger-soft",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-control-md md:min-h-control-sm px-3 text-xs gap-1.5",
  md: "min-h-control-md px-4 text-sm gap-2",
  lg: "min-h-control-lg px-5 text-base gap-2",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled,
  disabledReason,
  leftIcon,
  rightIcon,
  className,
  children,
  type = "button",
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      type={type}
      disabled={isDisabled}
      title={isDisabled && disabledReason ? disabledReason : props.title}
      className={cn(
        "inline-flex items-center justify-center rounded-pill font-semibold transition-colors duration-150 select-none whitespace-nowrap",
        "disabled:opacity-40 disabled:pointer-events-none cursor-pointer",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      <span>{children}</span>
      {!loading ? rightIcon : null}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const ICON_SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-control-md w-control-md md:h-control-sm md:w-control-sm",
  md: "h-control-md w-control-md",
  lg: "h-control-lg w-control-lg",
};

export function IconButton({
  label,
  icon,
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={props.title ?? label}
      className={cn(
        "inline-flex items-center justify-center rounded-pill transition-colors duration-150 shrink-0",
        "disabled:opacity-40 disabled:pointer-events-none cursor-pointer",
        VARIANT_CLASSES[variant],
        ICON_SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {icon}
      <span className="sr-only">{label}</span>
    </button>
  );
}
