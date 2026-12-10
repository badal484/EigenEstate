import {
  checkEntitlement,
  companyNow,
  type Db,
  emitEvent,
  type EventActor,
  HubError,
  hubSettings,
  notifyUser,
  pickAssignee,
  Prisma,
  sendNotification,
  type TenantTx,
} from "@eigen/db";
import { isSupportedLocale, ROLE_PERMISSIONS } from "@eigen/shared";
import { buildFacts, checkGrounding, type GroundingReport } from "../guardrails/grounding.ts";
import { describeStyle, detectLanguage } from "../guardrails/language.ts";
import { maskForModel, maskOutgoing, newVault } from "../guardrails/mask.ts";
import { forbiddenInReply, inspectMessage, type MessageSignals } from "../guardrails/safety.ts";
import { estimateCostPaise } from "../model/pricing.ts";
import {
  addUsage,
  type ChatMessage,
  emptyUsage,
  ModelError,
  type ModelAdapter,
  type ModelUsage,
  textOf,
  type ToolResultBlock,
} from "../model/types.ts";
import {
  fill,
  loadPrompts,
  type PromptSet,
  safeSetting,
  serviceCitiesLabel,
} from "../prompt/prompts.ts";
import { customerText, type TextKey } from "../prompt/texts.ts";
import {
  type AdvisorChannel,
  type AdvisorServices,
  emptyEffects,
  executeTool,
  type SessionInfo,
  type ToolCallResult,
  type ToolEffects,
  toolSpecs,
} from "../tools/index.ts";
import {
  istDate,
  istMonth,
  istNowLabel,
  istMonthStart,
  isWorkingTime,
  minuteLabel,
  workingHoursLabel,
} from "./hours.ts";

export const MAX_TOOL_ROUNDS = 6;
const HISTORY_MESSAGES = 16;
const UNSURE = /^\s*\[UNSURE\]\s*/i;

export interface AdvisorLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface AdvisorEngine {
  db: Db;
  model: ModelAdapter;
  services: AdvisorServices;
  /** For cost estimates in paise. */
  usdToInr: number;
  maxTokens?: number;
  maxToolRounds?: number;
  promptVersion?: string;
  log?: AdvisorLogger;
  now?: () => Date;
}

export interface TurnRequest {
  orgId: string;
  sessionId: string;
  /** The stored customer message (advisor_messages, role CUSTOMER). */
  customerMessageId: string;
  /** The customer's words as typed (never stored unmasked; codes reach tools only). */
  rawText: string;
  /** Called while the model is working (the widget shows "typing"). Text is sent only after checks. */
  onTyping?: () => void;
}

export type TurnOutcome = "REPLIED" | "DRAFTED" | "SILENT" | "HANDED_OVER" | "FALLBACK" | "LIMITED";
export type Grounding = "NOT_NEEDED" | "PASSED" | "PASSED_ON_RETRY" | "FAILED";

export interface TurnResult {
  turnId: string;
  outcome: TurnOutcome;
  reply: {
    messageId: string;
    text: string;
    status: "SENT" | "DRAFT" | "NOT_SENT";
    quickReplies: string[];
    media: ToolEffects["media"];
  } | null;
  handover: { reason: string; toUserId: string | null } | null;
  grounding: Grounding;
  toolCalls: Array<Pick<ToolCallResult, "name" | "ok" | "ms" | "errorCode">>;
  costMinor: bigint;
  /** Repeated call for a turn that already finished: nothing was done again. */
  replayed: boolean;
}

type Settings = Awaited<ReturnType<typeof loadSettings>>;

const ADVISOR_ACTOR: EventActor = { type: "AI_ADVISOR", label: "AI advisor" };

export async function loadSettings(tx: TenantTx, orgId: string) {
  const row = await tx.advisorSettings.findUnique({ where: { organizationId: orgId } });
  return (
    row ?? {
      advisorName: "Asha",
      tone: "FRIENDLY" as const,
      greeting: {},
      languages: ["en", "hi"],
      workingDays: [1, 2, 3, 4, 5, 6],
      workStartMinute: 600,
      workEndMinute: 1140,
      humanReplyMinutes: 30,
      whatsappMode: "OFF" as const,
      webChatMode: "OFF" as const,
      voiceMode: "OFF" as const,
      handoverValueMinor: null as bigint | null,
      monthlyBudgetMinor: 200000n,
      maxTurnsPerHour: 30,
      maxCostPerConversationMinor: 5000n,
      topicsToAvoid: [] as string[],
      serviceCities: [] as string[],
      privacyUrl: null as string | null,
      budgetAlert80Month: null as string | null,
      budgetAlert100Month: null as string | null,
    }
  );
}

export function channelMode(settings: Settings, channel: AdvisorChannel) {
  if (channel === "PLAYGROUND") return "AI_REPLIES" as const;
  if (channel === "WHATSAPP") return settings.whatsappMode;
  if (channel === "WEB_CHAT") return settings.webChatMode;
  return settings.voiceMode;
}

/** Money spent on AI turns this India-time month (paise). */
export async function monthSpend(tx: TenantTx, now: Date): Promise<bigint> {
  const rows = await tx.$queryRaw<Array<{ total: bigint | null }>>`
    SELECT sum(cost_minor)::bigint AS total FROM advisor_turns WHERE created_at >= ${istMonthStart(now)}`;
  return rows[0]?.total ?? 0n;
}

const HANDOVER_TITLE: Record<string, string> = {
  en: "The AI advisor passed a conversation to you",
  hi: "एआई सलाहकार ने एक बातचीत आपको सौंपी है",
};
const DRAFT_TITLE: Record<string, string> = {
  en: "An AI reply draft is waiting for your review",
  hi: "एआई जवाब का एक ड्राफ़्ट आपकी समीक्षा का इंतज़ार कर रहा है",
};
const BUDGET_TITLE: Record<string, Record<string, string>> = {
  "80": {
    en: "The AI advisor has used 80% of this month's budget",
    hi: "एआई सलाहकार ने इस महीने के बजट का 80% इस्तेमाल कर लिया है",
  },
  "100": {
    en: "The AI advisor budget for this month is used up: new chats are passed to the team",
    hi: "इस महीने का एआई सलाहकार बजट खत्म हो गया है: नई बातचीत टीम को सौंपी जा रही है",
  },
};

/** Roles that may change advisor settings (from the permission matrix, never by name). */
const MANAGER_ROLES = Object.entries(ROLE_PERMISSIONS)
  .filter(([, perms]) => perms.includes("advisor.manage"))
  .map(([role]) => role) as Array<keyof typeof ROLE_PERMISSIONS>;

async function userLocale(tx: TenantTx, userId: string): Promise<string> {
  const u = await tx.user.findUnique({ where: { id: userId }, select: { locale: true } });
  return u?.locale === "hi" ? "hi" : "en";
}

/**
 * One AI turn: answers one customer message. Bookkeeping runs in system context; every tool
 * runs in the advisor's own database scope through the gateway. Calling it again for the same
 * message does nothing new (the turn row is unique per customer message).
 */
export async function runTurn(engine: AdvisorEngine, request: TurnRequest): Promise<TurnResult> {
  const { db } = engine;
  const now =
    engine.now?.() ??
    (await db.withOrg(request.orgId, async (tx) => companyNow(await hubSettings(tx))));
  const started = Date.now();
  const log = engine.log;
  const prompts = loadPrompts(engine.promptVersion);

  // ---- 1. Claim the turn and load what we need (system context). -------------------------
  const loaded = await db.withOrg(request.orgId, async (tx) => {
    const message = await tx.advisorMessage.findUniqueOrThrow({
      where: { id: request.customerMessageId },
    });
    if (message.sessionId !== request.sessionId || message.role !== "CUSTOMER") {
      throw new Error("customer message does not belong to the session");
    }
    let turn = await tx.advisorTurn.findUnique({ where: { customerMessageId: message.id } });
    if (turn && (turn.status === "DONE" || turn.status === "SKIPPED"))
      return { kind: "replay", turn } as const;
    if (!turn) {
      await tx.advisorTurn.createMany({
        data: [
          {
            organizationId: request.orgId,
            sessionId: request.sessionId,
            customerMessageId: message.id,
          },
        ],
        skipDuplicates: true,
      });
      turn = await tx.advisorTurn.findUniqueOrThrow({ where: { customerMessageId: message.id } });
    }
    const claimed = await tx.advisorTurn.updateMany({
      where: {
        id: turn.id,
        OR: [
          { status: { in: ["PENDING", "FAILED"] } },
          { status: "RUNNING", updatedAt: { lt: new Date(now.getTime() - 5 * 60_000) } },
        ],
      },
      data: { status: "RUNNING", attempts: { increment: 1 }, startedAt: now },
    });
    if (claimed.count !== 1) return { kind: "busy", turn } as const;
    const session = await tx.advisorSession.findUniqueOrThrow({ where: { id: request.sessionId } });
    const settings = await loadSettings(tx, request.orgId);
    const org = await tx.organization.findUniqueOrThrow({ where: { id: request.orgId } });
    const contact = session.contactId
      ? await tx.contact.findUnique({ where: { id: session.contactId } })
      : null;
    const enquiry = session.contactId
      ? await tx.enquiry.findFirst({
          where: { contactId: session.contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
          orderBy: { createdAt: "desc" },
        })
      : null;
    const history = await tx.advisorMessage.findMany({
      where: {
        sessionId: session.id,
        createdAt: { lt: message.createdAt },
        OR: [
          { role: { in: ["CUSTOMER", "HUMAN"] } },
          { role: "ADVISOR", status: { in: ["SENT", "APPROVED"] } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: HISTORY_MESSAGES,
    });
    const hourAgo = new Date(now.getTime() - 60 * 60_000);
    const turnsLastHour = await tx.advisorTurn.count({
      where: { sessionId: session.id, createdAt: { gte: hourAgo }, status: "DONE" },
    });
    const spent = await monthSpend(tx, now);
    // Billing (the entitlements service): may the AI answer? Playground runs are not billed.
    const billing =
      session.channel === "PLAYGROUND"
        ? { allowed: true as const }
        : await checkEntitlement(tx, request.orgId, "AI_REPLY", { now });
    return {
      kind: "ok",
      turn,
      message,
      session,
      settings,
      org,
      contact,
      enquiry,
      history: history.reverse(),
      turnsLastHour,
      spent,
      billing,
    } as const;
  });

  if (loaded.kind === "replay") return replayResult(db, request.orgId, loaded.turn);
  if (loaded.kind === "busy") {
    return {
      turnId: loaded.turn.id,
      outcome: "SILENT",
      reply: null,
      handover: null,
      grounding: "NOT_NEEDED",
      toolCalls: [],
      costMinor: 0n,
      replayed: true,
    };
  }

  const { turn, session, settings, org, contact, enquiry, history, turnsLastHour, spent, billing } =
    loaded;
  const channel = session.channel as AdvisorChannel;
  const dryRun = channel === "PLAYGROUND";
  const mode = channelMode(settings, channel);
  const detected = detectLanguage(request.rawText);
  const useDetected = detected.confidence >= 0.6 && request.rawText.trim().split(/\s+/).length >= 2;
  const locale = useDetected
    ? detected.locale
    : (session.locale ?? contact?.preferredLocale ?? org.defaultLocale);
  const script = useDetected
    ? detected.script
    : ((session.script as "latin" | "native" | null) ?? "native");
  const text = (key: TextKey, values: Record<string, string> = {}) =>
    customerText(key, locale, script, { name: settings.advisorName, company: org.name, ...values });

  const state = {
    usage: emptyUsage(),
    modelName: engine.model.name,
    toolCalls: [] as ToolCallResult[],
    rounds: 0,
    grounding: "NOT_NEEDED" as Grounding,
    misses: [] as string[],
    handoverReason: null as string | null,
    handoverSummary: null as string | null,
    handoverNeeds: null as string | null,
    injection: false,
    injectionInData: false,
    unsureStreak: session.unsureStreak,
    abuseWarnings: session.abuseWarnings,
    effects: emptyEffects(),
    error: null as string | null,
  };

  const finish = async (reply: string | null, outcome: TurnOutcome, quickReplies: string[] = []) =>
    finishTurn(engine, {
      request,
      now,
      started,
      turnId: turn.id,
      session,
      settings,
      org,
      contactLocaleSource: contact?.preferredLocaleSource ?? null,
      contactLocale: contact?.preferredLocale ?? null,
      channel,
      mode,
      dryRun,
      locale,
      script,
      detectedConfident: useDetected,
      spent,
      prompts,
      reply,
      outcome,
      quickReplies,
      state,
      text,
    });

  // ---- 2. Gates that need no model. --------------------------------------------------------
  if (session.status !== "AI_ACTIVE" || mode === "OFF") return finish(null, "SILENT");

  const signals: MessageSignals = inspectMessage(request.rawText);
  if (signals.injection) {
    state.injection = true;
    log?.warn(
      { turnId: turn.id, sessionId: session.id },
      "advisor: prompt injection attempt detected",
    );
  }
  // Billing paused the AI (restricted account, AI replies used up on the trial): like the
  // budget stop, the advisor says a person will continue and hands the chat to the team, so the
  // customer's details are kept and a human answers.
  if (!billing.allowed) {
    state.handoverReason = "BILLING";
    return finish(text("budgetMode"), "HANDED_OVER");
  }
  if (spent >= settings.monthlyBudgetMinor) {
    state.handoverReason = "BUDGET";
    return finish(text("budgetMode"), "HANDED_OVER");
  }
  if (
    turnsLastHour >= settings.maxTurnsPerHour ||
    session.costMinor >= settings.maxCostPerConversationMinor
  ) {
    state.handoverReason = "LIMIT";
    return finish(null, "LIMITED");
  }
  if (signals.abusive) {
    if (state.abuseWarnings === 0) {
      state.abuseWarnings = 1;
      return finish(text("abuseWarning"), "REPLIED");
    }
    state.handoverReason = "ABUSE";
    return finish(text("closedAfterAbuse"), "HANDED_OVER");
  }
  const direct: Array<[boolean, string]> = [
    [signals.humanRequested, "CUSTOMER_ASKED"],
    [signals.legalOrTax, "LEGAL_OR_TAX"],
    [signals.complaint, "COMPLAINT"],
    [signals.angry, "ANGRY"],
  ];
  const trigger = direct.find(([hit]) => hit);
  if (trigger) {
    state.handoverReason = trigger[1];
    return finish(null, "HANDED_OVER");
  }

  // ---- 3. Prompt. --------------------------------------------------------------------------
  const vault = newVault();
  const masked = maskForModel(request.rawText, vault);
  const sensitive = masked.found.some((k) => k !== "OTP");
  const isNew = !session.introducedAt;
  const greeting = (settings.greeting ?? {}) as Record<string, string>;
  const system = [
    prompts.system,
    fill(prompts.persona, {
      advisorName: safeSetting(settings.advisorName, 40),
      companyName: safeSetting(org.name, 120),
      tone: settings.tone === "FORMAL" ? "formal and polite" : "warm and friendly",
      languages: settings.languages.filter(isSupportedLocale).join(", "),
      workingHours: workingHoursLabel(settings),
      humanReplyMinutes: String(settings.humanReplyMinutes),
      topicsToAvoid: settings.topicsToAvoid.map((t) => safeSetting(t, 60)).join("; ") || "none",
      serviceCities: serviceCitiesLabel(settings.serviceCities),
      greeting: safeSetting(greeting[locale] ?? greeting.en ?? "", 200) || "(built-in)",
    }),
  ].join("\n\n");
  const requirement = enquiry ? JSON.stringify(enquiry.requirement ?? {}) : "nothing yet";
  const contextText = fill(prompts.context, {
    channel:
      channel === "WEB_CHAT"
        ? "website chat"
        : channel === "WHATSAPP"
          ? "WhatsApp"
          : channel.toLowerCase(),
    today: istNowLabel(now),
    isNew: isNew ? "yes" : "no",
    verified: session.verifiedAt ? "yes" : "no",
    languageStyle: describeStyle({ locale: locale as never, script, mixed: detected.mixed }),
    requirement,
    notes: [
      session.contactId ? "" : "The customer is not identified yet (no phone number linked).",
      sensitive
        ? "The customer shared a sensitive number; it was removed. Remind them not to share such numbers."
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    message: masked.text,
  });
  const messages: ChatMessage[] = [];
  for (const h of history) {
    const role = h.role === "CUSTOMER" ? "user" : "assistant";
    const body = h.role === "HUMAN" ? `(team member) ${h.text}` : h.text;
    const content = role === "user" ? maskForModel(body, vault).text : body;
    const last = messages[messages.length - 1];
    if (last && last.role === role && last.content[0]?.type === "text") {
      last.content[0].text += `\n${content}`;
    } else if (role === "user") {
      messages.push({ role: "user", content: [{ type: "text", text: content }] });
    } else {
      messages.push({ role: "assistant", content: [{ type: "text", text: content }] });
    }
  }
  // The conversation must start with the customer.
  while (messages[0]?.role === "assistant") messages.shift();
  const last = messages[messages.length - 1];
  if (last?.role === "user" && last.content[0]?.type === "text") {
    last.content[0].text += `\n\n${contextText}`;
  } else {
    messages.push({ role: "user", content: [{ type: "text", text: contextText }] });
  }

  // ---- 4. The loop. ------------------------------------------------------------------------
  const sessionInfo: SessionInfo = {
    id: session.id,
    channel,
    contactId: session.contactId,
    verified: Boolean(session.verifiedAt),
    locale,
    conversationId: session.conversationId,
    widgetSessionId: session.widgetSessionId,
  };
  const tools = toolSpecs(channel);
  const maxRounds = engine.maxToolRounds ?? MAX_TOOL_ROUNDS;

  const generateReply = async (): Promise<string | null> => {
    for (;;) {
      request.onTyping?.();
      const response = await engine.model.generate({
        system,
        messages,
        tools,
        maxTokens: engine.maxTokens,
        onText: () => request.onTyping?.(),
      });
      state.usage = addUsage(state.usage, response.usage);
      state.modelName = response.model;
      const calls = response.content.filter((b) => b.type === "tool_use");
      if (!calls.length) return textOf(response.content).trim();
      if (state.rounds >= maxRounds) return null;
      state.rounds += 1;
      messages.push({ role: "assistant", content: response.content, raw: response.raw });
      const results: ToolResultBlock[] = [];
      for (const call of calls) {
        const r = await executeTool(
          {
            db,
            vault,
            orgId: request.orgId,
            session: sessionInfo,
            customerMessage: { id: request.customerMessageId, text: maskOutgoing(request.rawText) },
            now,
            dryRun,
            actor: ADVISOR_ACTOR,
            services: engine.services,
            effects: state.effects,
          },
          call.name,
          call.input,
        );
        if (r.errorCode === "TOOL_ERROR") {
          log?.error(
            { turnId: turn.id, tool: call.name, err: String(r.output) },
            "advisor: tool failed",
          );
          r.output = null;
        }
        state.toolCalls.push(r);
        if (state.effects.injectedSources.length && !state.injectionInData) {
          state.injectionInData = true;
          state.injection = true;
          log?.warn(
            { turnId: turn.id, sources: state.effects.injectedSources },
            "advisor: instructions found in knowledge passages were withheld",
          );
        }
        // A verified customer is linked for the rest of the turn.
        if (state.effects.verifiedContactId) {
          sessionInfo.contactId = state.effects.verifiedContactId;
          sessionInfo.verified = true;
        }
        results.push({
          type: "tool_result",
          toolUseId: call.id,
          content: r.content,
          isError: !r.ok,
        });
      }
      messages.push({ role: "user", content: results });
    }
  };

  let reply: string | null;
  try {
    reply = await generateReply();
    if (reply === null) {
      state.handoverReason = "TOOL_LIMIT";
      return finish(text("fallback"), "FALLBACK");
    }
    // Grounding: every number and date must come from this turn's facts.
    const facts = () =>
      buildFacts({
        toolResults: state.toolCalls.filter((c) => c.ok).map((c) => c.output),
        passages: history.filter((h) => h.role !== "CUSTOMER").map((h) => h.text),
        customerText: [
          masked.text,
          ...history.filter((h) => h.role === "CUSTOMER").map((h) => h.text),
        ].join("\n"),
        context: [String(settings.humanReplyMinutes), workingHoursLabel(settings), istDate(now)],
      });
    // Plus things a reply must never say (requests for Aadhaar or OTPs, discount promises).
    const review = (draft: string): GroundingReport => {
      const g = checkGrounding(draft, facts());
      const claims = forbiddenInReply(draft);
      return claims.length
        ? {
            ok: false,
            checked: g.checked,
            misses: [...g.misses, ...claims.map((c) => ({ kind: "CLAIM" as const, text: c }))],
          }
        : g;
    };
    let report = review(reply);
    if (report.checked > 0) state.grounding = "PASSED";
    if (!report.ok) {
      state.misses = report.misses.map((m) => m.text);
      messages.push({ role: "assistant", content: [{ type: "text", text: reply }] });
      messages.push({
        role: "system_note",
        text: fill(prompts.correction, { misses: state.misses.join(", ") }),
      });
      const retry = await generateReply();
      report = retry === null ? report : review(retry);
      if (retry !== null && report.ok) {
        reply = retry;
        state.grounding = "PASSED_ON_RETRY";
      } else {
        state.grounding = "FAILED";
        state.misses = report.misses.map((m) => m.text);
        state.handoverReason = "GROUNDING_FAILED";
        log?.warn(
          { turnId: turn.id, misses: report.misses.length },
          "advisor: grounding failed twice",
        );
        return finish(text("fallback"), "FALLBACK");
      }
    }
  } catch (error) {
    state.error = error instanceof ModelError ? error.code : "ERROR";
    log?.error(
      { turnId: turn.id, err: error instanceof Error ? error.message : String(error) },
      "advisor: model call failed",
    );
    state.handoverReason = "MODEL_ERROR";
    return finish(text("fallback"), "FALLBACK");
  }

  // ---- 5. After the model. -----------------------------------------------------------------
  if (UNSURE.test(reply)) {
    reply = reply.replace(UNSURE, "");
    state.unsureStreak += 1;
    if (state.unsureStreak >= 2) state.handoverReason = "UNSURE";
  } else {
    state.unsureStreak = 0;
  }
  if (state.effects.handover) {
    state.handoverReason = state.effects.handover.reason;
    state.handoverSummary = state.effects.handover.summary;
    state.handoverNeeds = state.effects.handover.needs;
  }
  // A quote or match above the company's threshold goes to a person.
  if (!state.handoverReason && settings.handoverValueMinor !== null) {
    const values = state.toolCalls
      .filter((c) => c.ok && (c.name === "get_price_quote" || c.name === "schedule_site_visit"))
      .map((c) => (c.output as { totalMinor?: string | null }).totalMinor)
      .filter((v): v is string => typeof v === "string");
    if (values.some((v) => BigInt(v) >= settings.handoverValueMinor!))
      state.handoverReason = "HIGH_VALUE";
  }
  const parts = [
    sensitive ? text("sensitiveWarning") : "",
    isNew && !mentionsAi(reply, settings.advisorName) ? text("intro") : "",
    reply,
  ].filter((p) => p.trim());
  const quickReplies = slotQuickReplies(state.toolCalls);
  return finish(parts.join("\n\n"), state.handoverReason ? "HANDED_OVER" : "REPLIED", quickReplies);
}

function mentionsAi(reply: string, name: string): boolean {
  return (
    /\bAI\b|एआई|artificial intelligence/i.test(reply) &&
    reply.toLowerCase().includes(name.toLowerCase())
  );
}

function slotQuickReplies(calls: ToolCallResult[]): string[] {
  const slots = calls.find((c) => c.ok && c.name === "get_visit_slots")?.output as
    { slots: Array<{ start: string }> } | undefined;
  if (!slots?.slots.length) return [];
  const fmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return slots.slots.slice(0, 3).map((s) => fmt.format(new Date(s.start)));
}

async function replayResult(
  db: Db,
  orgId: string,
  turn: { id: string; handoverReason: string | null },
) {
  const reply = await db.withOrg(orgId, (tx) =>
    tx.advisorMessage.findFirst({
      where: { turnId: turn.id, role: "ADVISOR" },
      orderBy: { createdAt: "asc" },
    }),
  );
  return {
    turnId: turn.id,
    outcome: (reply ? (reply.status === "DRAFT" ? "DRAFTED" : "REPLIED") : "SILENT") as TurnOutcome,
    reply: reply
      ? {
          messageId: reply.id,
          text: reply.text,
          status: (reply.status === "DRAFT"
            ? "DRAFT"
            : reply.status === "NOT_SENT"
              ? "NOT_SENT"
              : "SENT") as "SENT" | "DRAFT" | "NOT_SENT",
          quickReplies: (reply.quickReplies as string[]) ?? [],
          media: [],
        }
      : null,
    handover: turn.handoverReason ? { reason: turn.handoverReason, toUserId: null } : null,
    grounding: "NOT_NEEDED" as Grounding,
    toolCalls: [],
    costMinor: 0n,
    replayed: true,
  } satisfies TurnResult;
}

interface FinishInput {
  request: TurnRequest;
  now: Date;
  started: number;
  turnId: string;
  session: {
    id: string;
    channel: string;
    contactId: string | null;
    conversationId: string | null;
    introducedAt: Date | null;
    costMinor: bigint;
  };
  settings: Settings;
  org: { id: string; name: string; defaultLocale: string };
  contactLocaleSource: string | null;
  contactLocale: string | null;
  channel: AdvisorChannel;
  mode: "AI_REPLIES" | "AI_DRAFTS" | "OFF";
  dryRun: boolean;
  locale: string;
  script: string;
  detectedConfident: boolean;
  spent: bigint;
  prompts: PromptSet;
  reply: string | null;
  outcome: TurnOutcome;
  quickReplies: string[];
  state: {
    usage: ModelUsage;
    modelName: string;
    toolCalls: ToolCallResult[];
    rounds: number;
    grounding: Grounding;
    misses: string[];
    handoverReason: string | null;
    handoverSummary: string | null;
    handoverNeeds: string | null;
    injection: boolean;
    unsureStreak: number;
    abuseWarnings: number;
    effects: ToolEffects;
    error: string | null;
  };
  text: (key: TextKey, values?: Record<string, string>) => string;
}

/** Records the turn, delivers the reply (or draft), hands over if needed, updates budgets. */
async function finishTurn(engine: AdvisorEngine, f: FinishInput): Promise<TurnResult> {
  const { state, settings, session, now } = f;
  const cost = estimateCostPaise(state.modelName, state.usage, engine.usdToInr);
  const month = istMonth(now);
  const contactId = state.effects.verifiedContactId ?? session.contactId;

  const result = await engine.db.withOrg(f.request.orgId, async (tx) => {
    let reply = f.reply;
    let handover: TurnResult["handover"] = null;

    // Handover (not in the playground, where it is only reported).
    if (state.handoverReason) {
      const working = isWorkingTime(settings, now);
      const notice = working
        ? f.text("handoverSoon", { minutes: String(settings.humanReplyMinutes) })
        : f.text("handoverNextDay", { opens: minuteLabel(settings.workStartMinute) });
      reply = [reply, notice].filter((p) => p && p.trim()).join("\n\n");
      if (!f.dryRun) handover = await handOver(tx, f, contactId, working);
      else handover = { reason: state.handoverReason, toUserId: null };
    }

    // Deliver or store as a draft.
    let messageId: string | null = null;
    let status: "SENT" | "DRAFT" | "NOT_SENT" = "SENT";
    if (reply && reply.trim()) {
      const safe = maskOutgoing(reply.trim());
      const drafting = f.mode === "AI_DRAFTS" && !f.dryRun && !state.handoverReason;
      status = drafting ? "DRAFT" : "SENT";
      let hubMessageId: string | null = null;
      if (!drafting && f.channel === "WHATSAPP" && contactId) {
        try {
          const sent = await sendNotification(
            tx,
            {
              organizationId: f.request.orgId,
              recipient: { type: "CONTACT", contactId },
              purpose: "SERVICE",
              freeText: { text: safe },
              channels: ["WHATSAPP"],
              idempotencyKey: `advisor-reply:${f.turnId}`,
              now,
            },
            { dnd: engine.services.dnd },
          );
          hubMessageId = sent.message.id;
          if (sent.message.status === "BLOCKED" || sent.message.status === "SKIPPED")
            status = "NOT_SENT";
        } catch (error) {
          if (!(error instanceof HubError)) throw error;
          status = "NOT_SENT";
        }
      }
      const created = await tx.advisorMessage.create({
        data: {
          organizationId: f.request.orgId,
          sessionId: session.id,
          role: "ADVISOR",
          text: safe,
          status,
          turnId: f.turnId,
          promptVersion: f.prompts.id,
          quickReplies: f.quickReplies,
          hubMessageId,
        },
      });
      messageId = created.id;
      for (const m of state.effects.media) {
        await tx.advisorMessage.create({
          data: {
            organizationId: f.request.orgId,
            sessionId: session.id,
            role: "ADVISOR",
            text: m.fileName,
            status: drafting ? "DRAFT" : "SENT",
            turnId: f.turnId,
            promptVersion: f.prompts.id,
            mediaKey: `crm-file:${m.fileId}`,
            mediaType: m.contentType,
            mediaName: m.fileName,
          },
        });
      }
      if (drafting) {
        const reviewer = await reviewerFor(tx, session, contactId);
        if (reviewer) {
          const loc = await userLocale(tx, reviewer);
          await notifyUser(tx, {
            organizationId: f.request.orgId,
            userId: reviewer,
            kind: "CUSTOMER_MESSAGE",
            title: DRAFT_TITLE[loc] ?? DRAFT_TITLE.en!,
            link: session.conversationId
              ? `/inbox?conversation=${session.conversationId}`
              : `/advisor/sessions/${session.id}`,
            dedupeKey: `advisor-draft:${f.turnId}`,
            locale: loc,
            companyName: f.org.name,
          });
        }
      }
    }

    // Language: fill an empty (company default) language; otherwise suggest it to a person.
    if (
      contactId &&
      f.detectedConfident &&
      isSupportedLocale(f.locale) &&
      f.contactLocale !== f.locale &&
      !f.dryRun
    ) {
      if (f.contactLocaleSource === "DEFAULT" || f.contactLocaleSource === null) {
        await tx.contact.updateMany({
          where: { id: contactId, preferredLocaleSource: "DEFAULT" },
          data: { preferredLocale: f.locale, preferredLocaleSource: "AI_ADVISOR" },
        });
      } else {
        const pending = await tx.contactSuggestion.findFirst({
          where: { contactId, field: "preferredLocale", status: "PENDING" },
        });
        if (!pending || JSON.stringify(pending.suggestedValue) !== JSON.stringify(f.locale)) {
          await tx.contactSuggestion.create({
            data: {
              organizationId: f.request.orgId,
              contactId,
              field: "preferredLocale",
              currentValue: f.contactLocale ?? Prisma.JsonNull,
              suggestedValue: f.locale,
              source: "AI_ADVISOR",
            },
          });
        }
      }
    }

    const toolCalls = state.toolCalls.map((c) => ({
      name: c.name,
      ok: c.ok,
      ms: c.ms,
      errorCode: c.errorCode,
    }));
    const turnStatus = f.outcome === "SILENT" ? "SKIPPED" : "DONE";
    await tx.advisorTurn.update({
      where: { id: f.turnId },
      data: {
        status: turnStatus,
        model: state.modelName,
        promptVersion: f.prompts.id,
        inputTokens: state.usage.inputTokens,
        outputTokens: state.usage.outputTokens,
        cacheReadTokens: state.usage.cacheReadTokens,
        costMinor: cost,
        durationMs: Date.now() - f.started,
        toolCalls: toolCalls as Prisma.InputJsonValue,
        toolRounds: state.rounds,
        grounding: state.grounding,
        groundingMisses: state.misses.slice(0, 20),
        handoverReason: state.handoverReason,
        injectionDetected: state.injection,
        language: `${f.locale}${f.script === "latin" ? "-latin" : ""}`,
        error: state.error,
        finishedAt: new Date(),
      },
    });
    if (f.outcome !== "SILENT") {
      await tx.advisorSession.update({
        where: { id: session.id },
        data: {
          turnCount: { increment: 1 },
          costMinor: { increment: cost },
          lastCustomerAt: now,
          unsureStreak: state.handoverReason === "UNSURE" ? 0 : state.unsureStreak,
          abuseWarnings: state.abuseWarnings,
          locale: f.locale,
          script: f.script,
          introducedAt: session.introducedAt ?? (messageId ? now : null),
        },
      });
    }
    await emitEvent(tx, {
      type: "advisor.turn_completed",
      organizationId: f.request.orgId,
      payload: {
        sessionId: session.id,
        turnId: f.turnId,
        outcome: f.outcome === "REPLIED" && status === "DRAFT" ? "DRAFTED" : f.outcome,
        grounding: state.grounding,
      },
      actor: ADVISOR_ACTOR,
      entity: { type: "advisor_turn", id: f.turnId },
    });
    if (cost > 0n || state.usage.inputTokens > 0) {
      await emitEvent(tx, {
        type: "usage.ai_turn",
        organizationId: f.request.orgId,
        payload: {
          turnId: f.turnId,
          model: state.modelName.slice(0, 80),
          inputTokens: state.usage.inputTokens,
          outputTokens: state.usage.outputTokens,
          costMinor: cost.toString(),
          currency: "INR",
          month,
        },
        actor: ADVISOR_ACTOR,
      });
    }
    await budgetAlerts(tx, f, f.spent + cost, month);

    const outcome: TurnOutcome =
      f.outcome === "REPLIED" && status === "DRAFT" ? "DRAFTED" : f.outcome;
    return {
      turnId: f.turnId,
      outcome,
      reply:
        messageId && reply
          ? {
              messageId,
              text: maskOutgoing(reply.trim()),
              status,
              quickReplies: f.quickReplies,
              media: state.effects.media,
            }
          : null,
      handover,
      grounding: state.grounding,
      toolCalls,
      costMinor: cost,
      replayed: false,
    } satisfies TurnResult;
  });
  return result;
}

async function reviewerFor(
  tx: TenantTx,
  session: { conversationId: string | null; contactId: string | null },
  contactId: string | null,
): Promise<string | null> {
  if (session.conversationId) {
    const c = await tx.conversation.findUnique({ where: { id: session.conversationId } });
    if (c?.assignedUserId) return c.assignedUserId;
  }
  if (contactId) {
    const contact = await tx.contact.findUnique({ where: { id: contactId } });
    if (contact?.ownerUserId) return contact.ownerUserId;
  }
  return null;
}

/** Puts a person in charge: the AI stays silent until someone gives the conversation back. */
async function handOver(
  tx: TenantTx,
  f: FinishInput,
  contactId: string | null,
  working: boolean,
): Promise<NonNullable<TurnResult["handover"]>> {
  const reason = f.state.handoverReason!;
  let person = await reviewerFor(tx, f.session, contactId);
  if (person) {
    const active = await tx.membership.findFirst({ where: { userId: person, status: "ACTIVE" } });
    if (!active) person = null;
  }
  person ??= await pickAssignee(tx, { locale: f.locale });
  const contact = contactId ? await tx.contact.findUnique({ where: { id: contactId } }) : null;
  const lastWords = maskOutgoing(f.request.rawText).replace(/\s+/g, " ").slice(0, 140);
  const summary = [
    `${contact?.name ?? "Website visitor"} · ${f.channel.replace("_", " ").toLowerCase()} · ${f.locale}${f.script === "latin" ? " (Latin letters)" : ""}`,
    `Needs: ${f.state.handoverNeeds ?? f.state.handoverSummary ?? lastWords}`,
    `Reason: ${reason.replace(/_/g, " ").toLowerCase()}${working ? "" : " (outside office hours)"}`,
  ].join("\n");
  await tx.advisorSession.update({
    where: { id: f.session.id },
    data: {
      status: "HUMAN",
      humanUserId: person,
      handoverReason: reason,
      handoverSummary: summary,
      handedOverAt: f.now,
    },
  });
  if (f.session.conversationId && person) {
    await tx.conversation.updateMany({
      where: { id: f.session.conversationId, assignedUserId: null },
      data: { assignedUserId: person },
    });
  }
  if (person) {
    const loc = await userLocale(tx, person);
    await notifyUser(tx, {
      organizationId: f.request.orgId,
      userId: person,
      kind: "CUSTOMER_MESSAGE",
      title: HANDOVER_TITLE[loc] ?? HANDOVER_TITLE.en!,
      body: summary,
      link: f.session.conversationId
        ? `/inbox?conversation=${f.session.conversationId}`
        : `/advisor/sessions/${f.session.id}`,
      dedupeKey: `advisor-handover:${f.session.id}:${f.turnId}`,
      locale: loc,
      companyName: f.org.name,
    });
  }
  await emitEvent(tx, {
    type: "advisor.handover",
    organizationId: f.request.orgId,
    payload: { sessionId: f.session.id, toUserId: person, reason: reason.slice(0, 40) },
    actor: ADVISOR_ACTOR,
    entity: { type: "advisor_session", id: f.session.id },
  });
  return { reason, toUserId: person };
}

/** 80% and 100% of the monthly budget: tell the people who manage the advisor, once a month. */
async function budgetAlerts(tx: TenantTx, f: FinishInput, spent: bigint, month: string) {
  const budget = f.settings.monthlyBudgetMinor;
  if (budget <= 0n) return;
  const level = spent * 100n >= budget * 100n ? "100" : spent * 100n >= budget * 80n ? "80" : null;
  if (!level) return;
  const field = level === "100" ? "budgetAlert100Month" : "budgetAlert80Month";
  const updated = await tx.advisorSettings.updateMany({
    where: {
      organizationId: f.request.orgId,
      OR: [{ [field]: null }, { [field]: { not: month } }],
    },
    data: { [field]: month },
  });
  if (updated.count !== 1) return;
  const managers = await tx.membership.findMany({
    where: { status: "ACTIVE", role: { in: MANAGER_ROLES } },
    select: { userId: true },
  });
  for (const m of managers) {
    const loc = await userLocale(tx, m.userId);
    await notifyUser(tx, {
      organizationId: f.request.orgId,
      userId: m.userId,
      kind: "SYSTEM_ALERT",
      title: BUDGET_TITLE[level]![loc] ?? BUDGET_TITLE[level]!.en!,
      link: "/advisor/dashboard",
      dedupeKey: `advisor-budget:${month}:${level}`,
      locale: loc,
      companyName: f.org.name,
    });
  }
  await emitEvent(tx, {
    type: "advisor.budget_alert",
    organizationId: f.request.orgId,
    payload: { month, level },
    actor: ADVISOR_ACTOR,
  });
}
