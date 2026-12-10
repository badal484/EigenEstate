import { cn } from "./cn";

export type BrandLoaderVariant = "screen" | "inline";
export type BrandLoaderSize = "sm" | "md" | "lg";

export interface BrandLoaderProps {
  /** "screen" renders the full-workspace loading view; "inline" renders the 22-28px mark. */
  variant?: BrandLoaderVariant;
  /** Size for the inline variant: sm (22px), md (26px), lg (28px). */
  size?: BrandLoaderSize;
  /** Accessible status text (e.g. translated "Loading your workspace…"). */
  label?: string;
  /** Whether to show the label visually next to the inline mark (screen variant always shows it). */
  showLabel?: boolean;
  /** Whether the screen variant waits 0.3s before fading in (CSS animation-delay). */
  delay?: boolean;
  /** Whether the screen variant fills the viewport as a fixed overlay. */
  fullScreen?: boolean;
  /** Set true when inside a button that already provides accessible text. */
  decorative?: boolean;
  className?: string;
}

const INLINE_SIZE_CLASSES: Record<BrandLoaderSize, string> = {
  sm: "ee-inline-sm",
  md: "ee-inline-md",
  lg: "ee-inline-lg",
};

/**
 * Shared Eigen Estate brand loader using the two-swoosh swept E mark.
 * Follows the active theme (`ink` #0b0b0c on light, #f4f4f2 on dark) and respects `prefers-reduced-motion`.
 */
export function BrandLoader({
  variant = "inline",
  size = "sm",
  label = "Loading your workspace\u2026",
  showLabel = false,
  delay = true,
  fullScreen = false,
  decorative = false,
  className,
}: BrandLoaderProps) {
  if (variant === "screen") {
    const body = (
      <div
        className={cn("ee-loader-screen", className)}
        role="status"
        aria-live="polite"
      >
        <div className="ee-mark ee-loop" aria-hidden="true">
          <div className="ee-lay ee-low" />
          <div className="ee-lay ee-top" />
        </div>
        <div className="ee-ltext">{label}</div>
        <div className="ee-track" aria-hidden="true">
          <i className="ee-track-bar" />
        </div>
      </div>
    );

    const delayed = delay ? <div className="ee-loader-delay">{body}</div> : body;

    if (fullScreen) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-0">
          {delayed}
        </div>
      );
    }

    return (
      <div className="flex min-h-full w-full items-center justify-center bg-surface-0 py-space-12">
        {delayed}
      </div>
    );
  }

  return (
    <span
      className={cn("inline-flex items-center gap-2 shrink-0", className)}
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "status", "aria-live": "polite" })}
    >
      <span
        className={cn("ee-mark ee-loop", INLINE_SIZE_CLASSES[size])}
        aria-hidden="true"
      >
        <span className="ee-lay ee-low" />
        <span className="ee-lay ee-top" />
      </span>
      {!decorative && showLabel ? (
        <span className="text-sm text-ink-muted font-medium">{label}</span>
      ) : null}
      {!decorative && !showLabel ? (
        <span className="sr-only">{label}</span>
      ) : null}
    </span>
  );
}

export interface HeaderLogoIntroProps {
  /** Plays the 0.85 s sweep-in animation when true; renders static lockup when false. */
  play?: boolean;
  className?: string;
}

/**
 * Website header lockup with the 0.85 s first-visit sweep-in animation.
 * Never blocks page content and stays static under `prefers-reduced-motion`.
 */
export function HeaderLogoIntro({ play = false, className }: HeaderLogoIntroProps) {
  return (
    <span
      className={cn("ee-header-intro", play && "ee-play", className)}
      aria-hidden="true"
    >
      <span className="ee-mark">
        <span className="ee-lay ee-low" />
        <span className="ee-lay ee-top" />
      </span>
      <span className="ee-word" />
    </span>
  );
}
