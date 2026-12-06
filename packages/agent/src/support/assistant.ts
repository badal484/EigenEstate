/**
 * The Help assistant: answers a company user about their own account. It may only call the
 * read-only diagnostic tools (each in its own READ ONLY transaction in the person's company and
 * record scope) and the help search. Every answer passes the grounding check and the reply
 * filter; personal numbers are masked before the model sees tool results. Its cost is
 * platform-paid and recorded on the turn, apart from the company's AI budget.
 */
import { randomUUID } from "node:crypto";
import {
  type Db,
  DIAGNOSTIC_TOOLS,
  type Prisma,
  type DiagnosticResult,
  type DiagnosticTool,
  runDiagnostic,
} from "@eigen/db";
import { isSupportedLocale, type MembershipRole } from "@eigen/shared";
import type { EmbeddingAdapter } from "../embeddings/index.ts";
import { buildFacts, checkGrounding } from "../guardrails/grounding.ts";
import { maskForModel, newVault } from "../guardrails/mask.ts";
import { forbiddenInReply } from "../guardrails/safety.ts";
import { estimateCostPaise } from "../model/pricing.ts";
import {
  addUsage,
  type ChatMessage,
  emptyUsage,
  type ModelAdapter,
  type ToolSpec,
  type ToolUseBlock,
  textOf,
} from "../model/types.ts";
import { fill } from "../prompt/prompts.ts";
import { searchHelpArticles } from "./help.ts";
import { loadSupportPrompts } from "./prompts.ts";

export interface SupportEngine {
  db: Db;
  model: ModelAdapter;
  embeddings: EmbeddingAdapter | null;
  usdToInr: number;
}

export interface SupportReply {
  sessionId: string;
  turnId: string;
  answer: string;
  links: Array<{ label: string; href: string }>;
  offerPerson: boolean;
}

const LANG_NAME: Record<string, string> = { en: "English", hi: "Hindi" };
const MAX_ROUNDS = 4;

const ARG_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "The record id, if the person gave or opened one." },
    contactQuery: {
      type: "string",
      description: "A customer name or part of a phone number, if the person named one.",
    },
  },
  additionalProperties: false,
};
const DESCRIPTIONS: Record<DiagnosticTool, string> = {
  why_was_message_not_sent:
    "Why a message to a customer was not sent or delivered: the status timeline and each blocking reason with its meaning and fix.",
  why_is_campaign_paused:
    "Why a campaign is paused or not sending: auto-pause reason, caller ID, calling window, budget.",
  call_problem: "Why an AI call failed or was not made: status, failure reason, reply speed.",
  document_stuck: "Why a document is not ready: status, password, better copy, scanner, allowance.",
  whatsapp_health:
    "WhatsApp connection, quality rating and template statuses with rejection reasons.",
  billing_status: "Plan, unpaid invoices, wallet balance and the restricted reason.",
  integration_health:
    "Failing webhooks, paused providers (circuit breakers) and the last nightly check.",
};
export const SUPPORT_TOOLS: ToolSpec[] = [
  ...DIAGNOSTIC_TOOLS.map((name) => ({
    name,
    description: DESCRIPTIONS[name],
    inputSchema: ARG_SCHEMA,
  })),
  {
    name: "search_help_articles",
    description: "Search Eigen Estate help articles (how features work).",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

const PERSON =
  /\b(human|person|real person|someone|agent|support team|talk to (a|someone)|call me)\b|इंसान|व्यक्ति|किसी से बात|insaan|kisi se baat/iu;

const TEXT = {
  en: {
    person:
      "I will pass this to the Eigen Estate support team with what I found. You can send it as a ticket now, chat with a person during business hours, or ask for a call back.",
    unsure:
      "I could not find a sure answer in your account. I can pass this to the Eigen Estate support team with what I checked.",
    denied: "Your role cannot see this. An owner or admin of your company can check it.",
  },
  hi: {
    person:
      "मैं जो मिला उसके साथ इसे Eigen Estate सपोर्ट टीम को भेज दूँगा। आप अभी टिकट भेज सकते हैं, कार्य समय में किसी व्यक्ति से चैट कर सकते हैं, या कॉल बैक माँग सकते हैं।",
    unsure:
      "मुझे आपके खाते में पक्का जवाब नहीं मिला। मैंने जो जाँचा, उसके साथ इसे Eigen Estate सपोर्ट टीम को भेज सकता हूँ।",
    denied: "आपकी भूमिका यह नहीं देख सकती। आपकी कंपनी का मालिक या एडमिन इसे जाँच सकता है।",
  },
};

function istToday(now: Date) {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Masks phone numbers, emails and codes in a tool result before the model sees it. */
function maskedJson(value: unknown): string {
  return maskForModel(JSON.stringify(value), newVault()).text;
}

export async function runSupportTurn(
  engine: SupportEngine,
  input: { orgId: string; userId: string; sessionId?: string; message: string; now?: Date },
): Promise<SupportReply> {
  const now = input.now ?? new Date();
  const sessionId = input.sessionId ?? randomUUID();
  const prompts = loadSupportPrompts();
  const ctx = await engine.db.withMember(
    { orgId: input.orgId, userId: input.userId },
    async (tx) => {
      const member = await tx.membership.findFirstOrThrow({
        where: { userId: input.userId },
        include: { user: true, organization: true },
      });
      const history = await tx.supportAssistantTurn.findMany({
        where: { sessionId },
        orderBy: { createdAt: "asc" },
        take: 6,
      });
      const account = await tx.billingAccount.findUnique({
        where: { organizationId: input.orgId },
      });
      const plan = account
        ? await tx.billingPlan.findUnique({ where: { id: account.planId } })
        : null;
      return { member, history, plan };
    },
  );
  const role = ctx.member.role as MembershipRole;
  const locale = isSupportedLocale(ctx.member.user.locale) ? ctx.member.user.locale : "en";
  const t = locale === "hi" ? TEXT.hi : TEXT.en;
  const system = fill(prompts.system, {
    language: LANG_NAME[locale] ?? "English",
    today: istToday(now),
    role,
    company: ctx.member.organization.name.replace(/[\r\n<>#`{}]/g, " ").slice(0, 80),
  });

  const toolResults: unknown[] = [];
  const toolLog: Array<{ tool: string; args: unknown; result: unknown }> = [];
  const links: Array<{ label: string; href: string }> = [];
  let anyFound = false;
  let anyDenied = false;
  let usage = emptyUsage();
  let modelName = engine.model.name;

  const askedForPerson = PERSON.test(input.message);
  const messages: ChatMessage[] = [];
  for (const h of ctx.history) {
    messages.push({ role: "user", content: [{ type: "text", text: h.question }] });
    if (h.answer) messages.push({ role: "assistant", content: [{ type: "text", text: h.answer }] });
  }
  messages.push({
    role: "user",
    content: [{ type: "text", text: maskForModel(input.message, newVault()).text }],
  });

  const runTool = async (call: ToolUseBlock): Promise<unknown> => {
    const args = (call.input ?? {}) as { id?: string; contactQuery?: string; query?: string };
    if (call.name === "search_help_articles") {
      const hits = await engine.db.withMember({ orgId: input.orgId, userId: input.userId }, (tx) =>
        searchHelpArticles(tx, engine.embeddings, {
          q: String(args.query ?? input.message),
          locale,
          planCode: ctx.plan?.code ?? null,
          features: ctx.plan
            ? Object.entries((ctx.plan.features ?? {}) as Record<string, boolean>)
                .filter(([, v]) => v)
                .map(([k]) => k)
            : [],
          limit: 3,
        }),
      );
      for (const h of hits) links.push({ label: `article:${h.title}`, href: `/help/${h.slug}` });
      if (hits.length) anyFound = true;
      return { articles: hits };
    }
    if (!(DIAGNOSTIC_TOOLS as readonly string[]).includes(call.name))
      return { error: "UNKNOWN_TOOL" };
    // READ ONLY: the database refuses any write inside this transaction.
    const result: DiagnosticResult = await engine.db.withMember(
      { orgId: input.orgId, userId: input.userId },
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return runDiagnostic(tx, {
          orgId: input.orgId,
          role,
          tool: call.name as DiagnosticTool,
          args: {
            id: typeof args.id === "string" ? args.id.slice(0, 80) : undefined,
            contactQuery:
              typeof args.contactQuery === "string" ? args.contactQuery.slice(0, 80) : undefined,
          },
          now,
        });
      },
    );
    if (!result.allowed) {
      anyDenied = true;
      return { allowed: false };
    }
    if (result.found) anyFound = true;
    links.push(...result.links);
    return { found: result.found, facts: result.facts };
  };

  let answer = "";
  let grounding = "NOT_NEEDED";
  let offerPerson = askedForPerson;
  if (askedForPerson) {
    answer = t.person;
  } else {
    let corrected = false;
    for (let round = 0; round < MAX_ROUNDS + 2; round++) {
      const response = await engine.model.generate({
        system,
        messages,
        tools: SUPPORT_TOOLS,
        maxTokens: 900,
      });
      usage = addUsage(usage, response.usage);
      modelName = response.model;
      const calls = response.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
      if (calls.length && round < MAX_ROUNDS) {
        messages.push({ role: "assistant", content: response.content, raw: response.raw });
        const results = [];
        for (const call of calls) {
          const result = await runTool(call);
          toolResults.push(result);
          toolLog.push({ tool: call.name, args: call.input, result });
          results.push({
            type: "tool_result" as const,
            toolUseId: call.id,
            content: maskedJson(result),
          });
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      const text = textOf(response.content);
      const report = checkGrounding(
        text,
        buildFacts({
          toolResults,
          passages: [],
          customerText: input.message,
          context: [istToday(now)],
        }),
      );
      const forbidden = forbiddenInReply(text);
      if (text && report.ok && forbidden.length === 0) {
        answer = text;
        grounding = report.checked ? (corrected ? "PASSED_ON_RETRY" : "PASSED") : "NOT_NEEDED";
        break;
      }
      if (!corrected && text) {
        corrected = true;
        messages.push({ role: "assistant", content: response.content, raw: response.raw });
        messages.push({
          role: "system_note",
          text: fill(prompts.correction, {
            misses: [...report.misses.map((m) => m.text), ...forbidden].join(", "),
          }),
        });
        continue;
      }
      grounding = "FAILED";
      answer = anyDenied ? t.denied : t.unsure;
      offerPerson = true;
      break;
    }
    if (!answer) {
      answer = anyDenied ? t.denied : t.unsure;
      offerPerson = true;
    }
    if (!anyFound && !anyDenied) offerPerson = true;
  }

  const uniqueLinks = [...new Map(links.map((l) => [l.href, l])).values()].slice(0, 6);
  const costMinor = askedForPerson ? 0n : estimateCostPaise(modelName, usage, engine.usdToInr);
  const turn = await engine.db.withMember({ orgId: input.orgId, userId: input.userId }, (tx) =>
    tx.supportAssistantTurn.create({
      data: {
        organizationId: input.orgId,
        userId: input.userId,
        sessionId,
        question: input.message.slice(0, 2000),
        answer,
        tools: toolLog as unknown as Prisma.InputJsonValue,
        links: uniqueLinks as unknown as Prisma.InputJsonValue,
        promptVersion: prompts.id,
        grounding,
        costMinor,
        locale,
        createdAt: now,
      },
    }),
  );
  return { sessionId, turnId: turn.id, answer, links: uniqueLinks, offerPerson };
}

/** The diagnosis a ticket keeps: what the assistant was asked, which tools ran and what they found. */
export async function assistantDiagnosis(
  db: Db,
  input: { orgId: string; userId: string; sessionId: string },
) {
  return db.withMember({ orgId: input.orgId, userId: input.userId }, async (tx) => {
    const turns = await tx.supportAssistantTurn.findMany({
      where: { sessionId: input.sessionId },
      orderBy: { createdAt: "asc" },
    });
    return {
      sessionId: input.sessionId,
      turns: turns.map((x) => ({
        question: x.question,
        answer: x.answer,
        tools: x.tools,
        at: x.createdAt.toISOString(),
      })),
    };
  });
}

/** Marks the session's turns as followed by a ticket (not deflected). */
export async function linkAssistantTicket(
  db: Db,
  input: { orgId: string; userId: string; sessionId: string; ticketId: string },
) {
  await db.withMember({ orgId: input.orgId, userId: input.userId }, (tx) =>
    tx.supportAssistantTurn.updateMany({
      where: { sessionId: input.sessionId },
      data: { ticketId: input.ticketId },
    }),
  );
}
