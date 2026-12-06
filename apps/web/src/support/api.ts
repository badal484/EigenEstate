import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import type {
  assistantReplySchema,
  helpArticleSchema,
  helpArticleSummarySchema,
  incidentSchema,
  presenceSchema,
  proactiveAlertSchema,
  ticketDetailSchema,
  ticketSummarySchema,
} from "@eigen/shared";
import { api } from "../lib/api.ts";

export type HelpSummary = z.infer<typeof helpArticleSummarySchema>;
export type HelpArticle = z.infer<typeof helpArticleSchema>;
export type AssistantReply = z.infer<typeof assistantReplySchema>;
export type TicketSummary = z.infer<typeof ticketSummarySchema>;
export type TicketDetail = z.infer<typeof ticketDetailSchema>;
export type Presence = z.infer<typeof presenceSchema>;
export type ProactiveAlert = z.infer<typeof proactiveAlertSchema>;
export type Incident = z.infer<typeof incidentSchema>;

export const qs = (params: Record<string, string | undefined | null | false>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export function useHelpSearch(q: string, screen: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["help", q, screen],
    queryFn: () => api.get<{ items: HelpSummary[] }>(`/help/articles${qs({ q, screen })}`),
    enabled,
  });
}

export function useTickets() {
  return useQuery({
    queryKey: ["support", "tickets"],
    queryFn: () => api.get<{ items: TicketSummary[] }>("/support/tickets"),
  });
}

export function useTicket(id: string) {
  return useQuery({
    queryKey: ["support", "ticket", id],
    queryFn: () => api.get<TicketDetail>(`/support/tickets/${id}`),
    refetchInterval: 15_000,
  });
}

export function usePresence(enabled: boolean) {
  return useQuery({
    queryKey: ["support", "presence"],
    queryFn: () => api.get<Presence>("/support/presence"),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useAlerts(enabled: boolean) {
  return useQuery({
    queryKey: ["support", "alerts"],
    queryFn: () => api.get<{ items: ProactiveAlert[] }>("/support/alerts"),
    enabled,
    refetchInterval: 5 * 60_000,
  });
}

export function useIncident() {
  return useQuery({
    queryKey: ["support", "incident"],
    queryFn: () => api.get<{ incident: Incident | null }>("/support/incident"),
    refetchInterval: 5 * 60_000,
  });
}
