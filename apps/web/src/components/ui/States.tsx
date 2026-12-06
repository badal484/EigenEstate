import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@eigen/ui";
import { useErrorText } from "../../lib/forms.ts";
import { Alert } from "./Alert.tsx";
import { Button } from "./Button.tsx";

export function Spinner({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" data-testid="loading" className="space-y-space-3 py-space-4">
      <span className="sr-only">{label ?? t("common.loading")}</span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-row-height w-full" />
      <Skeleton className="h-row-height w-full" />
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return (
    <Alert
      tone="error"
      data-testid="error-state"
      className="flex flex-wrap items-center justify-between gap-space-3"
    >
      <span>{errorText(error)}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      )}
    </Alert>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p
      data-testid="empty-state"
      className="rounded-lg border border-border bg-surface-100 p-space-6 text-center body text-ink-muted"
    >
      {children}
    </p>
  );
}

export function PageHeader({
  title,
  intro,
  actions,
}: {
  title: string;
  intro?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-space-3">
      <div>
        <h1 className="heading-1 text-ink">{title}</h1>
        {intro && <p className="mt-1 body text-ink-muted">{intro}</p>}
      </div>
      {actions}
    </div>
  );
}
