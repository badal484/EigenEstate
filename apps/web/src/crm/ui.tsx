import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type TextareaHTMLAttributes, forwardRef, useId, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { PipelineStageDto, ProjectDto } from "@eigen/shared";
import { useToast } from "../components/ui/index.ts";
import { cn } from "../lib/cn.ts";
import { api } from "../lib/api.ts";
import { useErrorText } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";

export type Stage = PipelineStageDto;
export type Project = ProjectDto;
export interface MemberOption {
  userId: string;
  name: string;
  status: "ACTIVE" | "DEACTIVATED";
  role: string;
  membershipId: string;
  managerScope: "COMPANY" | "TEAMS";
  channelPartnerFirmId: string | null;
}

const TONES = {
  green: "bg-success-soft text-success ",
  amber: "bg-warning-soft text-warning ",
  blue: "bg-sky-100 text-sky-900 ",
  red: "bg-danger-soft text-danger ",
  slate: "bg-surface-200 text-ink-muted ",
  violet: "bg-violet-100 text-violet-800 ",
} as const;
export type Tone = keyof typeof TONES;

/** Colour per unit status (also used by the unit grid legend). */
export const UNIT_STATUS_TONE: Record<string, Tone> = {
  AVAILABLE: "green",
  ON_HOLD: "amber",
  BOOKED: "blue",
  SOLD: "violet",
  NOT_FOR_SALE: "slate",
};

export function Badge({ tone = "slate", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cn("inline-block rounded-full px-2 py-0.5 text-xs font-medium", TONES[tone])}>
      {children}
    </span>
  );
}

export const TextArea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }
>(function TextArea({ label, hint, id, className, ...rest }, ref) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        ref={ref}
        id={fieldId}
        rows={3}
        aria-describedby={hint ? `${fieldId}-hint` : undefined}
        className={cn(
          "rounded-md border border-border-control bg-surface-100 px-3 py-2 text-sm ",
          "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring",
          className,
        )}
        {...rest}
      />
      {hint && (
        <p id={`${fieldId}-hint`} className="text-xs text-ink-muted ">
          {hint}
        </p>
      )}
    </div>
  );
});

/** Label/value pairs. */
export function Facts({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-ink-muted ">{label}</dt>
          <dd className="font-medium break-words">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Simple tab strip (buttons with aria-pressed; keyboard friendly). */
export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: Array<{ key: K; label: string }>;
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 border-b border-border ">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          aria-pressed={tab.key === value}
          onClick={() => onChange(tab.key)}
          className={cn(
            "-mb-px min-h-control-md border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus-ring md:min-h-0",
            tab.key === value
              ? "border-brand-marigold text-brand-marigold "
              : "border-transparent text-ink-muted hover:text-ink ",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function TextLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="font-medium text-brand-marigold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring "
    >
      {children}
    </Link>
  );
}

/** A form section that opens on demand ("+ Add ..."). */
export function Disclosure({
  label,
  children,
  defaultOpen = false,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="min-h-control-md md:min-h-control-sm rounded-md border border-border-control px-3 py-1.5 text-sm font-medium hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring cursor-pointer"
        >
          {open ? "−" : "+"} {label}
        </button>
      </div>
      {open && children(() => setOpen(false))}
    </div>
  );
}

/** Runs an API change, shows a toast and refreshes the given queries. */
export function useRun() {
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  return async (
    fn: () => Promise<unknown>,
    done: string,
    invalidate: ReadonlyArray<readonly unknown[]> = [],
  ): Promise<boolean> => {
    try {
      await fn();
      toast.show(done, "success");
      await Promise.all(invalidate.map((key) => client.invalidateQueries({ queryKey: key })));
      return true;
    } catch (e) {
      toast.show(errorText(e), "error");
      return false;
    }
  };
}

// ---------------------------------------------------------------- shared lookups

export function useMembers() {
  const { can } = useSession();
  return useQuery({
    queryKey: ["members"],
    queryFn: () => api.get<MemberOption[]>("/team/members"),
    enabled: can("team.view"),
    staleTime: 60_000,
  });
}

/** Active members as <Select> options (with an optional empty first choice). */
export function useMemberOptions(empty?: string) {
  const members = useMembers();
  const { t } = useTranslation();
  return [
    ...(empty !== undefined ? [{ value: "", label: empty || t("crm.common.nobody") }] : []),
    ...(members.data ?? [])
      .filter((m) => m.status === "ACTIVE")
      .map((m) => ({ value: m.userId, label: m.name })),
  ];
}

export function useStages() {
  const { can } = useSession();
  return useQuery({
    queryKey: ["crm", "pipeline"],
    queryFn: () => api.get<Stage[]>("/crm/pipeline"),
    enabled: can("crm.deals.view"),
    staleTime: 60_000,
  });
}

export function useProjects() {
  const { can } = useSession();
  return useQuery({
    queryKey: ["crm", "projects"],
    queryFn: () => api.get<Project[]>("/crm/projects"),
    enabled: can("properties.view"),
  });
}
