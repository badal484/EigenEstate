import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { AudienceView, CampaignView, JourneyView, TemplateView } from "@eigen/shared";
import { Badge, type Tone } from "../crm/ui.tsx";
import { api } from "../lib/api.ts";
import { useDynamicT } from "../lib/forms.ts";

export const CAMPAIGNS_KEY = ["campaigns"] as const;
export const AUDIENCES_KEY = ["audiences"] as const;
export const JOURNEYS_KEY = ["journeys"] as const;
export const OUTBOUND_KEY = ["outbound"] as const;

/** Translates a value of a campaign list, e.g. ct("status", "RUNNING"). */
export function useCampaignT() {
  const dt = useDynamicT();
  return (group: string, value: string | null | undefined) =>
    value ? dt(`campaigns.${group}.${value}`, value) : "—";
}

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "slate",
  PENDING_APPROVAL: "amber",
  SCHEDULED: "blue",
  RUNNING: "green",
  PAUSED: "amber",
  STOPPED: "red",
  COMPLETED: "violet",
};

export function CampaignStatusBadge({ status }: { status: string }) {
  const ct = useCampaignT();
  return <Badge tone={STATUS_TONE[status] ?? "slate"}>{ct("status", status)}</Badge>;
}

export function useAudiences() {
  return useQuery({
    queryKey: [...AUDIENCES_KEY],
    queryFn: () => api.get<AudienceView[]>("/audiences"),
  });
}

export function useCampaigns() {
  return useQuery({
    queryKey: [...CAMPAIGNS_KEY],
    queryFn: () => api.get<CampaignView[]>("/campaigns"),
  });
}

export function useJourneys() {
  return useQuery({
    queryKey: [...JOURNEYS_KEY],
    queryFn: () => api.get<JourneyView[]>("/journeys"),
  });
}

export interface TemplateOption {
  key: string;
  name: string;
  purpose: "MARKETING" | "SERVICE";
}

/** Company message templates (key and name), for campaign variants and journey steps. */
export function useTemplateOptions() {
  return useQuery({
    queryKey: ["templates", "options"],
    queryFn: async (): Promise<TemplateOption[]> => {
      const rows = await api.get<TemplateView[]>("/templates");
      return rows
        .filter((r) => !r.archived)
        .map((r) => ({ key: r.key, name: r.name, purpose: r.purpose }));
    },
  });
}

/** "09:30" from minutes after midnight, and back. */
export const minuteToTime = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const timeToMinute = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** The seven weekday names, Sunday first (0 = Sunday, as in the API). */
export function useDayNames() {
  const { t } = useTranslation();
  return [0, 1, 2, 3, 4, 5, 6].map((d) => t(`campaigns.days.${String(d) as "0"}`));
}
