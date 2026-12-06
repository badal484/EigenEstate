import type { ReactNode } from "react";
import { Globe, Monitor, Moon, Sun } from "lucide-react";
import { cn } from "./cn";

export interface KanbanColumn<T> {
  id: string;
  title: string;
  count?: number;
  items: readonly T[];
  onDropItem?: (itemId: string, columnId: string) => void;
}

export interface KanbanBoardProps<T> {
  columns: readonly KanbanColumn<T>[];
  itemKey: (item: T) => string;
  renderCard: (item: T) => ReactNode;
  emptyLabel?: string;
  /** Names the scrolling board for screen readers (keyboard users can focus and scroll it). */
  label?: string;
}

export function KanbanBoard<T>({
  columns,
  itemKey,
  renderCard,
  emptyLabel = "—",
  label = "Board",
}: KanbanBoardProps<T>) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={label}
      className="relative flex gap-space-4 overflow-x-auto pb-2 focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      {columns.map((col) => (
        <div
          key={col.id}
          onDragOver={(e) => {
            if (col.onDropItem) e.preventDefault();
          }}
          onDrop={(e) => {
            if (!col.onDropItem) return;
            const id = e.dataTransfer.getData("text/plain");
            if (id) col.onDropItem(id, col.id);
          }}
          className="w-72 shrink-0 rounded-lg border border-border bg-surface-200 p-space-3 space-y-space-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="overline text-ink-muted">{col.title}</span>
            <span className="rounded-pill bg-surface-100 px-2 py-0.5 caption text-ink tabular-nums border border-border">
              {col.count ?? col.items.length}
            </span>
          </div>
          <div className="space-y-space-2">
            {col.items.length === 0 ? (
              <p className="caption text-ink-muted py-space-4 text-center">{emptyLabel}</p>
            ) : (
              col.items.map((item) => {
                const id = itemKey(item);
                return (
                  <div
                    key={id}
                    draggable={Boolean(col.onDropItem)}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", id)}
                    className="rounded-lg border border-border bg-surface-100 p-space-3 shadow-1"
                  >
                    {renderCard(item)}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

export type ChatSender = "customer" | "team" | "advisor" | "note";

export interface ChatBubbleProps {
  sender: ChatSender;
  author: string;
  timestamp?: string;
  children: ReactNode;
}

export function ChatBubble({ sender, author, timestamp, children }: ChatBubbleProps) {
  const alignRight = sender === "team";
  const bubbleClass =
    sender === "advisor"
      ? "bg-brand-marigold-soft text-ink border border-brand-marigold/20"
      : sender === "note"
        ? "bg-warning-soft text-warning border border-warning/30"
        : sender === "team"
          ? "bg-primary text-on-primary border border-transparent"
          : "bg-surface-100 text-ink border border-border";

  return (
    <div className={cn("flex flex-col gap-1", alignRight ? "items-end" : "items-start")}>
      <div className="flex items-center gap-2 caption text-ink-muted">
        <span>{author}</span>
        {timestamp ? <span className="tabular-nums">{timestamp}</span> : null}
      </div>
      <div className={cn("max-w-lg rounded-lg px-space-4 py-space-3 body", bubbleClass)}>
        {children}
      </div>
    </div>
  );
}

export function ChatThread({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-space-4", className)}>{children}</div>;
}

export interface ChartDatum {
  label: string;
  value: number;
}

const CHART_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];

export function BarChart({ data, title }: { data: readonly ChartDatum[]; title?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="space-y-space-3" role="img" aria-label={title ?? "Bar chart"}>
      {data.map((d, idx) => (
        <div key={d.label} className="space-y-1">
          <div className="flex items-center justify-between caption">
            <span className="text-ink-muted">{d.label}</span>
            <span className="font-mono font-semibold text-ink tabular-nums">{d.value}</span>
          </div>
          <div className="h-2.5 w-full rounded-pill bg-surface-200 overflow-hidden">
            <div
              className="h-full rounded-pill"
              style={{
                width: `${Math.max(4, Math.round((d.value / max) * 100))}%`,
                backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LineChart({ data, title }: { data: readonly ChartDatum[]; title?: string }) {
  if (data.length === 0) return null;
  const max = Math.max(1, ...data.map((d) => d.value));
  const width = 320;
  const height = 100;
  const stepX = data.length > 1 ? width / (data.length - 1) : width;
  const points = data
    .map(
      (d, i) =>
        `${Math.round(i * stepX)},${Math.round(height - (d.value / max) * (height - 16) - 8)}`,
    )
    .join(" ");

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-28 overflow-visible"
        role="img"
        aria-label={title ?? "Trend chart"}
      >
        <line x1="0" y1={height} x2={width} y2={height} stroke="var(--border)" strokeWidth="1" />
        <polyline
          fill="none"
          stroke="var(--chart-1)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points}
        />
      </svg>
      <div className="flex justify-between caption text-ink-muted tabular-nums">
        {data.map((d) => (
          <span key={d.label}>
            {d.label}: <strong className="text-ink">{d.value}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

export function DonutChart({ data, title }: { data: readonly ChartDatum[]; title?: string }) {
  const total = Math.max(
    1,
    data.reduce((acc, d) => acc + d.value, 0),
  );
  return (
    <div
      className="flex flex-wrap items-center gap-space-4"
      role="img"
      aria-label={title ?? "Distribution chart"}
    >
      <div className="space-y-1.5 flex-1 min-w-44">
        {data.map((d, idx) => (
          <div key={d.label} className="flex items-center justify-between gap-2 caption">
            <span className="inline-flex items-center gap-2 text-ink">
              <span
                className="h-2.5 w-2.5 rounded-pill shrink-0"
                style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
              />
              <span>{d.label}</span>
            </span>
            <span className="font-mono font-semibold text-ink tabular-nums">
              {d.value} ({Math.round((d.value / total) * 100)}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export type ThemeChoice = "system" | "light" | "dark";

export interface ThemeSwitcherProps {
  value: ThemeChoice;
  onChange: (choice: ThemeChoice) => void;
  labels: { system: string; light: string; dark: string; ariaLabel?: string };
}

export function ThemeSwitcher({ value, onChange, labels }: ThemeSwitcherProps) {
  const options: Array<{ id: ThemeChoice; label: string; icon: ReactNode }> = [
    {
      id: "system",
      label: labels.system,
      icon: <Monitor className="h-3.5 w-3.5" strokeWidth={1.5} />,
    },
    { id: "light", label: labels.light, icon: <Sun className="h-3.5 w-3.5" strokeWidth={1.5} /> },
    { id: "dark", label: labels.dark, icon: <Moon className="h-3.5 w-3.5" strokeWidth={1.5} /> },
  ];

  return (
    <div
      role="group"
      aria-label={labels.ariaLabel ?? "Theme"}
      className="flex w-full items-center gap-0.5 rounded-pill border border-border bg-surface-200 p-0.5"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          aria-pressed={value === opt.id}
          onClick={() => onChange(opt.id)}
          className={cn(
            "inline-flex flex-1 h-control-sm items-center justify-center gap-1 rounded-pill px-2.5 caption whitespace-nowrap cursor-pointer",
            value === opt.id
              ? "bg-primary text-on-primary font-semibold"
              : "text-ink-muted hover:text-ink",
          )}
        >
          {opt.icon}
          <span>{opt.label}</span>
        </button>
      ))}
    </div>
  );
}

export interface LanguageSwitcherProps {
  value: string;
  options: readonly { code: string; label: string }[];
  onChange: (code: string) => void;
  ariaLabel: string;
}

export function LanguageSwitcher({ value, options, onChange, ariaLabel }: LanguageSwitcherProps) {
  return (
    <label className="inline-flex items-center gap-1.5 rounded-pill border border-border-control bg-surface-100 px-3 h-control-sm text-ink">
      <Globe className="h-3.5 w-3.5 text-ink-muted shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-transparent caption text-ink focus:outline-none cursor-pointer"
      >
        {options.map((o) => (
          <option key={o.code} value={o.code}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
