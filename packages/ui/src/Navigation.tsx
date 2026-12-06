import type { ReactNode } from "react";
import { Check, ChevronRight, Search } from "lucide-react";
import { cn } from "./cn";

export interface TabItem {
  id: string;
  label: string;
  count?: number | string;
}

export interface TabsProps {
  items: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
}

export function Tabs({ items, activeId, onChange, className }: TabsProps) {
  return (
    <div
      role="tablist"
      className={cn("flex flex-wrap items-center gap-1 border-b border-border", className)}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              "inline-flex min-h-control-md items-center gap-2 border-b-2 px-space-3 body-strong transition-colors duration-150 cursor-pointer",
              active
                ? "border-brand-marigold text-ink"
                : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined ? (
              <span className="rounded-pill bg-surface-200 px-2 py-0.5 caption text-ink tabular-nums">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentedControlProps {
  items: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
  className?: string;
}

export function SegmentedControl({
  items,
  activeId,
  onChange,
  ariaLabel,
  className,
}: SegmentedControlProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center rounded-pill border border-border bg-surface-200 p-1",
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className={cn(
              "min-h-control-md md:min-h-control-sm rounded-pill px-space-3 caption transition-colors duration-150 cursor-pointer",
              active ? "bg-primary text-on-primary font-semibold" : "text-ink-muted hover:text-ink",
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

export interface BreadcrumbsProps {
  items: readonly BreadcrumbItem[];
  className?: string;
}

export function Breadcrumbs({ items, className }: BreadcrumbsProps) {
  return (
    <nav
      aria-label="Breadcrumb"
      className={cn("flex flex-wrap items-center gap-1.5 caption text-ink-muted", className)}
    >
      {items.map((item, idx) => (
        <span key={idx} className="inline-flex items-center gap-1.5">
          {idx > 0 ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          ) : null}
          {item.onClick && idx < items.length - 1 ? (
            <button type="button" onClick={item.onClick} className="hover:text-ink cursor-pointer">
              {item.label}
            </button>
          ) : (
            <span className={idx === items.length - 1 ? "text-ink font-semibold" : ""}>
              {item.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}

export interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  prevLabel?: string;
  nextLabel?: string;
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  prevLabel = "Prev",
  nextLabel = "Next",
}: PaginationProps) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
        className="h-control-md md:h-control-sm rounded-pill border border-border-control bg-surface-100 px-3 caption text-ink hover:bg-surface-200 disabled:opacity-40 cursor-pointer"
      >
        {prevLabel}
      </button>
      <span className="caption text-ink-muted tabular-nums">
        {page} / {Math.max(1, totalPages)}
      </span>
      <button
        type="button"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
        className="h-control-md md:h-control-sm rounded-pill border border-border-control bg-surface-100 px-3 caption text-ink hover:bg-surface-200 disabled:opacity-40 cursor-pointer"
      >
        {nextLabel}
      </button>
    </div>
  );
}

export interface StepperStep {
  id: string;
  label: string;
  status: "done" | "current" | "upcoming";
}

export interface StepperProps {
  steps: readonly StepperStep[];
  className?: string;
}

export function Stepper({ steps, className }: StepperProps) {
  return (
    <ol className={cn("flex flex-wrap items-center gap-space-4", className)}>
      {steps.map((s, idx) => (
        <li key={s.id} className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-pill caption font-semibold shrink-0",
              s.status === "done"
                ? "bg-success-soft text-success"
                : s.status === "current"
                  ? "bg-primary text-on-primary"
                  : "bg-surface-200 text-ink-muted",
            )}
          >
            {s.status === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={1.5} /> : idx + 1}
          </span>
          <span
            className={cn(
              "body",
              s.status === "current" ? "font-semibold text-ink" : "text-ink-muted",
            )}
          >
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

export interface TimelineItem {
  id: string;
  title: string;
  timestamp: string;
  description?: string;
  badge?: ReactNode;
}

export interface TimelineProps {
  items: readonly TimelineItem[];
  className?: string;
}

export function Timeline({ items, className }: TimelineProps) {
  return (
    <ol className={cn("relative space-y-space-4 border-l border-border pl-space-5", className)}>
      {items.map((item) => (
        <li key={item.id} className="relative space-y-1">
          <span
            aria-hidden="true"
            className="absolute -left-6 top-1.5 h-2.5 w-2.5 rounded-pill border-2 border-surface-100 bg-ink"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="body-strong text-ink">{item.title}</span>
            <div className="flex items-center gap-2">
              {item.badge}
              <span className="caption text-ink-muted tabular-nums">{item.timestamp}</span>
            </div>
          </div>
          {item.description ? <p className="body text-ink-muted">{item.description}</p> : null}
        </li>
      ))}
    </ol>
  );
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  breadcrumbs?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  breadcrumbs,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn("space-y-2", className)}>
      {breadcrumbs}
      <div className="flex flex-wrap items-start justify-between gap-space-4">
        <div className="space-y-1 min-w-0">
          <h1 className="heading-1 text-ink">{title}</h1>
          {description ? <p className="body text-ink-muted max-w-2xl">{description}</p> : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}

export interface FilterBarProps {
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function FilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search",
  filters,
  actions,
  className,
}: FilterBarProps) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-space-3 rounded-lg border border-border bg-surface-100 p-space-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-space-2 flex-1 min-w-0">
        {onSearchChange ? (
          <div className="relative flex-1 min-w-48 max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchValue ?? ""}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-control-sm w-full rounded-pill border border-border-control bg-surface-0 pl-9 pr-3 body text-ink placeholder:text-ink-muted"
            />
          </div>
        ) : null}
        {filters}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}
