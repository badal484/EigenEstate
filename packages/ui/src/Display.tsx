import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Info, ShieldAlert, X } from "lucide-react";
import { cn } from "./cn";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-surface-200 text-ink",
  brand: "bg-brand-marigold-soft text-ink",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-ink",
  brand: "bg-brand-marigold",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
}

export function Badge({ tone = "neutral", dot = true, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 caption whitespace-nowrap",
        BADGE_CLASSES[tone],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          className={cn("h-1.5 w-1.5 rounded-pill shrink-0", DOT_CLASSES[tone])}
          aria-hidden="true"
        />
      ) : null}
      <span>{children}</span>
    </span>
  );
}

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  density?: "dense" | "spacious";
  highlighted?: boolean;
}

export function Card({
  density = "dense",
  highlighted = false,
  className,
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border",
        highlighted ? "bg-brand-marigold-soft" : "bg-surface-100",
        density === "spacious" ? "p-space-6" : "p-space-4",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface StatCardProps {
  label: string;
  value: string | number;
  changeLabel?: string;
  changeTone?: "positive" | "negative" | "neutral";
  action?: ReactNode;
  className?: string;
}

export function StatCard({
  label,
  value,
  changeLabel,
  changeTone = "neutral",
  action,
  className,
}: StatCardProps) {
  return (
    <Card density="dense" className={cn("flex flex-col justify-between gap-2", className)}>
      <div className="flex items-start justify-between gap-2">
        <span className="overline text-ink-muted">{label}</span>
        {action}
      </div>
      <div className="heading-1 text-ink tabular-nums">{value}</div>
      {changeLabel ? (
        <div
          className={cn(
            "inline-flex items-center gap-1 caption",
            changeTone === "positive"
              ? "text-success"
              : changeTone === "negative"
                ? "text-danger"
                : "text-ink-muted",
          )}
        >
          {changeTone === "positive" ? (
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          ) : changeTone === "negative" ? (
            <ArrowDownRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          ) : null}
          <span>{changeLabel}</span>
        </div>
      ) : null}
    </Card>
  );
}

export type BannerTone = "info" | "warning" | "danger" | "restricted" | "incident";

const BANNER_CLASSES: Record<BannerTone, string> = {
  info: "bg-info-soft text-info border-info/20",
  warning: "bg-warning-soft text-warning border-warning/20",
  danger: "bg-danger-soft text-danger border-danger/20",
  restricted: "bg-danger-soft text-danger border-danger/30",
  incident: "bg-warning-soft text-warning border-warning/30",
};

export interface BannerProps {
  tone?: BannerTone;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

export function Banner({
  tone = "info",
  title,
  children,
  action,
  onDismiss,
  dismissLabel = "Dismiss",
  className,
}: BannerProps) {
  const Icon =
    tone === "danger" || tone === "restricted"
      ? ShieldAlert
      : tone === "warning" || tone === "incident"
        ? AlertTriangle
        : Info;
  return (
    <div
      role={tone === "danger" || tone === "restricted" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-space-4 py-space-3 body",
        BANNER_CLASSES[tone],
        className,
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <div className="min-w-0">
          {title ? <strong className="font-semibold mr-2">{title}</strong> : null}
          <span>{children}</span>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel}
            className="rounded-pill p-1 hover:bg-surface-300 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export interface EmptyStateProps {
  message: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ message, action, className }: EmptyStateProps) {
  return (
    <div
      data-testid="empty-state"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-surface-100 px-space-6 py-space-8 text-center",
        className,
      )}
    >
      <p className="body text-ink-muted max-w-md">{message}</p>
      {action}
    </div>
  );
}

export type SkeletonProps = HTMLAttributes<HTMLDivElement>;

export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-surface-200", className)}
      {...props}
    />
  );
}

export interface AvatarProps {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

export function Avatar({ name, size = "md", className }: AvatarProps) {
  const sizeClass =
    size === "sm" ? "h-7 w-7 caption" : size === "lg" ? "h-10 w-10 body-strong" : "h-8 w-8 caption";
  return (
    <span
      aria-label={name}
      className={cn(
        "inline-flex items-center justify-center rounded-pill bg-surface-200 font-semibold text-ink shrink-0 border border-border",
        sizeClass,
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

export interface LegalNoticeProps {
  children: ReactNode;
  className?: string;
}

export function LegalNotice({ children, className }: LegalNoticeProps) {
  return (
    <div
      role="note"
      className={cn(
        "flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft px-space-4 py-space-3 caption text-warning",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
