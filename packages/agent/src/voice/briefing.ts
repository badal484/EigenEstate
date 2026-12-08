import type { TenantTx } from "@eigen/db";
import { addSpeakable, formatIndianWords, money } from "@eigen/shared";
import { goalForCall, loadPlaybookText, type PlaybookGoal } from "./playbook.ts";

export interface CallBriefing {
  contact: {
    id: string;
    name: string;
    preferredLocale: string;
    formOfAddress: string;
    isReturning: boolean;
  } | null;
  relationshipSummary: string | null;
  pastActivity: {
    calls: number;
    chats: number;
    visits: number;
    lastInteractionSummary: string | null;
  };
  knownRequirements: Array<{
    text: string;
    source: string;
    /** For the spoken opening ("a 2 BHK in Baner"): size and localities only. */
    bhk?: string;
    localities?: string[];
    /** For the lead-call opening: where the lead came from ("MagicBricks") and the project. */
    sourceDetail?: string;
    projectName?: string;
  }>;
  openDeals: Array<{ id: string; title: string; stage: string }>;
  upcomingVisits: Array<{ id: string; project: string; scheduledAt: string }>;
  bookings: Array<{ id: string; reference: string; status: string }>;
  upcomingDeadlines: Array<{ title: string; dueDate: string; amountMinor: string | null }>;
  openServiceRequests: Array<{ id: string; subject: string; status: string }>;
  consentState: {
    optedOutAll: boolean;
    voiceServiceAllowed: boolean;
    voiceMarketingAllowed: boolean;
  };
  campaignGoal: string | null;
  playbookGoal: PlaybookGoal;
  doNotAskAgain: string[];
  prefetched: {
    matchingProperties: Array<{
      name: string;
      city: string | null;
      locality: string | null;
      minPriceSpoken: string | null;
    }>;
    nextVisitSlots: Array<{ label: string; date: string }>;
    nextPayment: { title: string; dueDate: string; amountMinor: string | null } | null;
  };
}

/**
 * The caller's first name, or null when the CRM has no real name (a lead that came with only a
 * phone number is often saved as the number itself, "Unknown", "WhatsApp lead" and so on).
 */
export function realFirstName(name: string | null | undefined): string | null {
  const t = (name ?? "").trim();
  if (!t || /\d{4,}/.test(t) || /^\+?[\d\s-]+$/.test(t)) return null;
  if (
    /^(unknown|no name|n\/?a|customer|lead|user|caller|guest|test|whatsapp|portal|new)\b/i.test(t)
  )
    return null;
  const first = t.split(/\s+/)[0] ?? "";
  return first.length >= 2 ? first : null;
}

/** The details a lead call tries to learn, in the order a person would usually ask them. */
const LEARN_ORDER = ["name", "location", "bhk", "budget", "timeline", "purpose"] as const;

/** What each enquiry purpose means, in plain words for the model. */
const PURPOSE_WORDS: Record<string, string> = {
  BUY_SELF_USE: "to buy and live in",
  BUY_INVESTMENT: "to buy as an investment",
  RENT: "to rent",
  SELL: "to sell",
  LET_OUT: "to let out",
};

function titleText(title: unknown, locale: string): string {
  if (typeof title === "string") return title;
  if (title && typeof title === "object") {
    const obj = title as Record<string, unknown>;
    const v = obj[locale] ?? obj.en ?? Object.values(obj)[0];
    if (typeof v === "string") return v;
  }
  return "Payment due";
}

/**
 * Builds the pre-call briefing inside the tenant transaction before the greeting is spoken.
 * Never placed in LiveKit room metadata; fetched only via the per-call token.
 */
export async function buildCallBriefing(
  tx: TenantTx,
  input: {
    organizationId: string;
    contactId: string | null;
    direction: string;
    campaignGoal?: string | null;
    locale: string;
  },
): Promise<CallBriefing> {
  if (!input.contactId) {
    const playbookGoal = goalForCall({
      direction: input.direction,
      campaignGoal: input.campaignGoal ?? null,
    });
    return {
      contact: null,
      relationshipSummary: null,
      pastActivity: { calls: 0, chats: 0, visits: 0, lastInteractionSummary: null },
      knownRequirements: [],
      openDeals: [],
      upcomingVisits: [],
      bookings: [],
      upcomingDeadlines: [],
      openServiceRequests: [],
      consentState: { optedOutAll: false, voiceServiceAllowed: true, voiceMarketingAllowed: false },
      campaignGoal: input.campaignGoal ?? null,
      playbookGoal,
      doNotAskAgain: [],
      prefetched: { matchingProperties: [], nextVisitSlots: [], nextPayment: null },
    };
  }

  const contact = await tx.contact.findFirst({
    where: { id: input.contactId, organizationId: input.organizationId },
    select: {
      id: true,
      name: true,
      preferredLocale: true,
      formOfAddress: true,
      relationshipSummary: true,
      optedOutAll: true,
      city: true,
      consents: {
        select: { channel: true, purpose: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
      enquiries: {
        select: {
          id: true,
          status: true,
          source: true,
          sourceDetail: true,
          purpose: true,
          requirement: true,
          interests: {
            select: { projectId: true },
            where: { projectId: { not: null } },
            orderBy: { createdAt: "desc" },
            take: 1,
          },
        },
        orderBy: { updatedAt: "desc" },
        take: 3,
      },
      deals: {
        select: {
          deal: {
            select: {
              id: true,
              title: true,
              stage: true,
            },
          },
        },
        take: 5,
      },
    },
  });

  if (!contact) {
    return buildCallBriefing(tx, { ...input, contactId: null });
  }

  const contactDealIds = contact.deals.map((d) => d.deal.id);

  const [pastCalls, pastChats, visits, bookings, serviceRequests, projects] = await Promise.all([
    tx.call.findMany({
      where: { organizationId: input.organizationId, contactId: contact.id, status: "COMPLETED" },
      select: { summary: true, startedAt: true },
      orderBy: { startedAt: "desc" },
      take: 3,
    }),
    tx.advisorSession.count({
      where: { organizationId: input.organizationId, contactId: contact.id },
    }),
    tx.siteVisit.findMany({
      where: { organizationId: input.organizationId, contactId: contact.id },
      select: { id: true, scheduledAt: true, status: true, projectId: true },
      orderBy: { scheduledAt: "desc" },
      take: 5,
    }),
    contactDealIds.length
      ? tx.booking.findMany({
          where: { organizationId: input.organizationId, dealId: { in: contactDealIds } },
          select: { id: true, reference: true, status: true, dealId: true },
          take: 3,
        })
      : Promise.resolve([]),
    tx.serviceRequest.findMany({
      where: {
        organizationId: input.organizationId,
        contactId: contact.id,
        status: { not: "CLOSED" },
      },
      select: { id: true, subject: true, status: true },
      take: 5,
    }),
    tx.project.findMany({
      where: { organizationId: input.organizationId },
      select: { id: true, name: true, city: true, locality: true },
      take: 5,
    }),
  ]);

  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const dealIds = bookings.map((b) => b.dealId);
  const deadlines = dealIds.length
    ? await tx.deadline.findMany({
        where: {
          organizationId: input.organizationId,
          dealId: { in: dealIds },
          status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] },
          dueDate: { not: null },
        },
        select: { title: true, dueDate: true, amountMinor: true },
        orderBy: { dueDate: "asc" },
        take: 3,
      })
    : [];

  const knownRequirements: CallBriefing["knownRequirements"] = [];
  const doNotAskAgain: string[] = realFirstName(contact.name) ? ["name"] : [];
  const latestEnq = contact.enquiries[0];
  if (latestEnq) {
    const reqObj = (latestEnq.requirement ?? {}) as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof reqObj.bhk === "number" || typeof reqObj.bhk === "string") {
      parts.push(`${reqObj.bhk} BHK`);
      doNotAskAgain.push("bhk");
    }
    if (Array.isArray(reqObj.localities) && reqObj.localities.length) {
      parts.push(`in ${reqObj.localities.join(", ")}`);
      doNotAskAgain.push("location");
    }
    if (typeof reqObj.budgetMaxMinor === "string" || typeof reqObj.budgetMaxMinor === "number") {
      try {
        parts.push(`around ${formatIndianWords(money(BigInt(reqObj.budgetMaxMinor)))}`);
        doNotAskAgain.push("budget");
      } catch {
        // Ignore malformed budget values.
      }
    }
    if (latestEnq.purpose) {
      // Plain words, never the stored code (the model would read "buy_self_use" aloud).
      parts.push(PURPOSE_WORDS[latestEnq.purpose] ?? "");
      doNotAskAgain.push("purpose");
    }
    if (typeof reqObj.timeline === "string" && reqObj.timeline) {
      parts.push(`timeline: ${reqObj.timeline}`);
      doNotAskAgain.push("timeline");
    }
    const projectId = latestEnq.interests[0]?.projectId;
    const project = projectId
      ? await tx.project.findUnique({ where: { id: projectId }, select: { name: true } })
      : null;
    if (project) parts.push(`(interested in ${project.name})`);
    if (parts.filter(Boolean).length) {
      knownRequirements.push({
        ...(latestEnq.sourceDetail ? { sourceDetail: latestEnq.sourceDetail } : {}),
        ...(project ? { projectName: project.name } : {}),
        text: parts.filter(Boolean).join(" "),
        source: latestEnq.source,
        ...(typeof reqObj.bhk === "number" || typeof reqObj.bhk === "string"
          ? { bhk: String(reqObj.bhk) }
          : {}),
        ...(Array.isArray(reqObj.localities)
          ? { localities: reqObj.localities.filter((l): l is string => typeof l === "string") }
          : {}),
      });
    }
  }

  const locale = contact.preferredLocale || input.locale || "en";
  const formOfAddress = contact.formOfAddress ?? (locale === "hi" ? "aap" : "polite");
  const playbookGoal = goalForCall({
    direction: input.direction,
    campaignGoal: input.campaignGoal ?? null,
    hasOpenServiceRequest: serviceRequests.length > 0,
    hasBooking: bookings.length > 0,
  });

  const voiceConsent = contact.consents.find((c) => c.channel === "CALL");
  const firstDeadline = deadlines[0];
  const nextPayment =
    firstDeadline && firstDeadline.dueDate
      ? {
          title: titleText(firstDeadline.title, locale),
          dueDate: firstDeadline.dueDate.toISOString().slice(0, 10),
          amountMinor: firstDeadline.amountMinor ? firstDeadline.amountMinor.toString() : null,
        }
      : null;

  const prefetchedProperties = projects.slice(0, 3).map((p) => ({
    name: p.name,
    city: p.city,
    locality: p.locality,
    minPriceSpoken: null,
  }));

  return addSpeakable(
    {
      contact: {
        id: contact.id,
        name: contact.name,
        preferredLocale: locale,
        formOfAddress,
        isReturning: pastCalls.length > 0 || pastChats > 0 || visits.length > 0,
      },
      relationshipSummary: contact.relationshipSummary,
      pastActivity: {
        calls: pastCalls.length,
        chats: pastChats,
        visits: visits.length,
        lastInteractionSummary: pastCalls[0]?.summary ?? null,
      },
      knownRequirements,
      openDeals: contact.deals.map((d) => ({
        id: d.deal.id,
        title: d.deal.title,
        stage: titleText(d.deal.stage.name, "en"),
      })),
      upcomingVisits: visits
        .filter((v) => v.status === "SCHEDULED")
        .map((v) => ({
          id: v.id,
          project: (v.projectId ? projectNames.get(v.projectId) : null) ?? "Property",
          scheduledAt: v.scheduledAt.toISOString(),
        })),
      bookings: bookings.map((b) => ({
        id: b.id,
        reference: b.reference,
        status: b.status,
      })),
      upcomingDeadlines: deadlines
        .filter((d): d is typeof d & { dueDate: Date } => Boolean(d.dueDate))
        .map((d) => ({
          title: titleText(d.title, locale),
          dueDate: d.dueDate.toISOString().slice(0, 10),
          amountMinor: d.amountMinor ? d.amountMinor.toString() : null,
        })),
      openServiceRequests: serviceRequests.map((s) => ({
        id: s.id,
        subject: s.subject,
        status: s.status,
      })),
      consentState: {
        optedOutAll: contact.optedOutAll,
        voiceServiceAllowed: !contact.optedOutAll,
        voiceMarketingAllowed: !contact.optedOutAll && voiceConsent?.status !== "WITHDRAWN",
      },
      campaignGoal: input.campaignGoal ?? null,
      playbookGoal,
      doNotAskAgain,
      prefetched: {
        matchingProperties: prefetchedProperties,
        nextVisitSlots: [],
        nextPayment,
      },
    },
    locale,
  );
}

/** Formats the briefing + playbook into a compact system prompt block for the voice agent. */
export function formatBriefingForPrompt(briefing: CallBriefing): string {
  const lines: string[] = [];
  lines.push(`Playbook goal: ${briefing.playbookGoal}`);
  const pb = loadPlaybookText(briefing.playbookGoal);
  if (pb) lines.push(pb.slice(0, 800));
  if (briefing.contact) {
    lines.push(
      `Caller: ${realFirstName(briefing.contact.name) ? briefing.contact.name : "(name not known yet: ask it naturally)"} | Preferred language: ${briefing.contact.preferredLocale} | Form of address: ${briefing.contact.formOfAddress} | Returning: ${briefing.contact.isReturning ? "yes" : "no"}`,
    );
  }
  if (briefing.relationshipSummary) {
    lines.push(`Relationship memory: ${briefing.relationshipSummary}`);
  }
  if (briefing.knownRequirements.length) {
    lines.push(
      `Known requirements (do not re-ask): ${briefing.knownRequirements.map((r) => `${r.text} [from ${r.source}]`).join("; ")}`,
    );
  }
  if (briefing.doNotAskAgain.length) {
    lines.push(`DO NOT ASK AGAIN: ${briefing.doNotAskAgain.join(", ")}`);
  }
  const missing = LEARN_ORDER.filter((k) => !briefing.doNotAskAgain.includes(k));
  if (missing.length) {
    lines.push(
      `Still unknown (learn these naturally during the talk, one question at a time, only when it fits; never as a form): ${missing.join(", ")}`,
    );
  }
  if (briefing.upcomingVisits.length) {
    lines.push(
      `Upcoming visits: ${briefing.upcomingVisits.map((v) => `${v.project} on ${v.scheduledAt}`).join("; ")}`,
    );
  }
  if (briefing.bookings.length) {
    lines.push(
      `Bookings: ${briefing.bookings.map((b) => `${b.reference} (${b.status})`).join("; ")}`,
    );
  }
  if (briefing.upcomingDeadlines.length) {
    lines.push(
      `Upcoming payment/deadlines: ${briefing.upcomingDeadlines.map((d) => `${d.title} due ${d.dueDate}`).join("; ")}`,
    );
  }
  if (briefing.openServiceRequests.length) {
    lines.push(
      `Open service requests: ${briefing.openServiceRequests.map((s) => `${s.subject} [${s.status}]`).join("; ")}`,
    );
  }
  return lines.join("\n");
}
