import { type ReactNode, useId } from "react";
import { cn } from "../../lib/cn.ts";

export interface CardProps {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A titled section. The title labels the region for screen readers. */
export function Card({ title, actions, children, className }: CardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn("min-w-0 rounded-lg border border-border bg-surface-100 p-space-5", className)}
    >
      {(title || actions) && (
        <div className="mb-space-3 flex items-center justify-between gap-space-3">
          {title && (
            <h2 id={titleId} className="heading-3 text-ink">
              {title}
            </h2>
          )}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
