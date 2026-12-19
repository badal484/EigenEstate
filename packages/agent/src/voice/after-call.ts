import {
  CALLBACK_TITLE_PREFIX,
  changeRequirement,
  emitEvent,
  learnEnquiryPurpose,
  learnFormOfAddress,
  pickAssignee,
  type TenantTx,
} from "@eigen/db";
import { CALL_OUTCOMES, type CallOutcome } from "@eigen/shared";
import { z } from "zod";
import { estimateCostPaise } from "../model/pricing.ts";
import { fill } from "../prompt/prompts.ts";
import type { AdvisorEngine } from "../runtime/turn.ts";
import { callFactsInput, toRequirement } from "../tools/index.ts";
import {
  detectCallScreener,
  detectMachineAnytime,
  loadVoicePrompts,
  redactForTranscript,
} from "./index.ts";
import { updateRelationshipSummary } from "./memory.ts";
import { budgetConfirmed, guardFacts } from "./tracker.ts";

/**
 * After-call work (Prompt 6): a summary, the outcome, requirement updates (add-only, conflicts
 * become suggestions), a next-step task, a timeline entry and usage. Runs once per call (the
 * call row is claimed first), also for calls that dropped. Test calls get a summary only:
 * nothing is written to the CRM.
 */

const ACTOR = { type: "AI_ADVISOR" as const, label: "AI advisor (after call)" };

export const afterCallOutputSchema = z.object({
  summary: z.string().trim().min(1).max(1500),
  outcome: z.enum(CALL_OUTCOMES).catch("OTHER"),
  nextStep: z.string().trim().max(300).nullable().catch(null),
  requirement: callFactsInput.partial().catch({}),
});
export type AfterCallOutput = z.infer<typeof afterCallOutputSchema>;

interface Line {
  speaker: string;
  text: string;
}
interface ToolRun {
  name: string;
  ok: boolean;
  output: unknown;
}

/** Without a model (FAKE): a plain record built from what happened on the call. */
export function templateRecord(input: {
  lines: Line[];
  tools: ToolRun[];
  status: string;
  handover: { reason?: string; result?: string } | null;
  presetOutcome: CallOutcome | null;
  contactName: string | null;
}): AfterCallOutput {
  const said = input.lines.filter((l) => l.speaker === "CALLER");
  const booked = input.tools.some(
    (t) => t.ok && (t.name === "schedule_site_visit" || t.name === "reschedule_site_visit"),
  );
  const searched = input.tools.filter((t) => t.ok && t.name === "search_properties").length;
  let outcome: CallOutcome =
    input.presetOutcome ??
    (booked
      ? "VISIT_BOOKED"
      : input.handover?.result === "CONNECTED"
        ? "TRANSFERRED"
        : input.handover
          ? "CALLBACK_REQUESTED"
          : said.length
            ? "QUALIFIED"
            : "OTHER");
  if (booked) outcome = "VISIT_BOOKED";
  const who = input.contactName ?? "The caller";
  const parts = [
    said.length
      ? `${who} spoke with the AI advisor (${said.length} ${said.length === 1 ? "turn" : "turns"}).`
      : `The call ended before ${who.toLowerCase() === "the caller" ? "the caller" : who} said anything (${input.status.toLowerCase().replace(/_/g, " ")}).`,
    searched ? `The advisor searched homes ${searched} ${searched === 1 ? "time" : "times"}.` : "",
    booked ? "A site visit was booked." : "",
    input.handover?.reason
      ? `A person was requested (${input.handover.reason.replace(/_/g, " ").toLowerCase()}).`
      : "",
  ].filter(Boolean);
  const nextStep =
    outcome === "VISIT_BOOKED"
      ? "Confirm the site visit with the customer a day before."
      : outcome === "CALLBACK_REQUESTED"
        ? "Call the customer back."
        : outcome === "QUALIFIED"
          ? "Follow up with matching homes."
          : null;
  return { summary: parts.join(" "), outcome, nextStep, requirement: {} };
}

/** The SYSTEM line the gateway writes when a person comes on after a call-screening assistant. */
const PERSON_AFTER_SCREENING = "A person answered after call screening";
/** More caller lines than this that are not machine words: someone real may have spoken. */
const MAX_OTHER_LINES = 3;

/**
 * An outgoing call that only a machine answered: voicemail, a network message or a
 * call-screening assistant, and no person after it (owner, 16 Dec: voicemails were recorded as
 * "callback requested" and gave the team HIGH "call back" tasks; 41 of 89 such records in 7
 * days). An answering machine counts as not reached (campaign rule). Checked on the 7 days of
 * production calls: the 46 calls it catches are all machines; lines that are not machine words
 * there are pieces of the same recording ("Thanks. Please stay on the line.").
 */
/**
 * Call minutes a company pays for: whole minutes of an answered call, rounded up. A call nobody
 * answered is never charged (its duration is ringing time).
 */
export function billableMinutes(call: {
  answeredAt: Date | null;
  durationSeconds: number | null;
}): number {
  if (!call.answeredAt) return 0;
  return Math.ceil(Math.max(0, call.durationSeconds ?? 0) / 60);
}

export function reachedOnlyMachine(direction: string, lines: Line[]): boolean {
  if (direction !== "OUTBOUND") return false;
  if (lines.some((l) => l.speaker === "SYSTEM" && l.text.startsWith(PERSON_AFTER_SCREENING))) {
    return false;
  }
  const said = lines.filter((l) => l.speaker === "CALLER").map((l) => l.text);
  const machine = (t: string) => detectMachineAnytime(t) || detectCallScreener(t);
  if (!said.some(machine)) return false;
  const other = said.filter((t) => !machine(t) && t.split(/\s+/).filter(Boolean).length >= 3);
  return other.length <= MAX_OTHER_LINES;
}

/** The model's reply: the first JSON object in it, checked; null if unusable. */
export function parseAfterCall(text: string): AfterCallOutput | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = afterCallOutputSchema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Nothing sensitive may end up in the record. */
const clean = (s: string | null) => (s === null ? null : redactForTranscript(s).text);

export async function runAfterCall(
  engine: AdvisorEngine,
  orgId: string,
  callId: string,
): Promise<"DONE" | "SKIPPED"> {
  const { db } = engine;
  const sys = { actor: "system" as const, orgId };
  const loaded = await db.withContext(sys, async (tx) => {
    const call = await tx.call.findUnique({ where: { id: callId } });
    if (!call || !call.endedAt || call.afterCallDoneAt) return null;
    const [turns, uses, org, contact] = await Promise.all([
      tx.callTurn.findMany({ where: { callId }, orderBy: { seq: "asc" } }),
      tx.callToolUse.findMany({ where: { callId }, orderBy: { createdAt: "asc" } }),
      tx.organization.findUniqueOrThrow({ where: { id: orgId } }),
      call.contactId ? tx.contact.findUnique({ where: { id: call.contactId } }) : null,
    ]);
    return { call, turns, uses, org, contact };
  });
  if (!loaded) return "SKIPPED";
  const { call, turns, uses, org, contact } = loaded;
  const lines = turns.map((t) => ({ speaker: t.speaker, text: t.text }));
  const tools = uses.map((u) => ({ name: u.name, ok: u.ok, output: u.output }));
  const handover = call.handover as { reason?: string; result?: string } | null;
  const template = templateRecord({
    lines,
    tools,
    status: call.status,
    handover,
    presetOutcome: call.outcome,
    contactName: contact?.name ?? null,
  });

  // The model writes the record when there was a conversation and a real model is set up.
  let record = template;
  let modelCost = 0n;
  const spoke = lines.some((l) => l.speaker === "CALLER");
  // Only a machine answered: nobody was reached, so no record to write and no task. What
  // happened on the call (a callback booked, a speech failure) still wins.
  const machineOnly = reachedOnlyMachine(call.direction, lines);
  if (machineOnly && template.outcome !== "VISIT_BOOKED" && !call.outcome) {
    record = {
      summary:
        "The call reached a voicemail, network message or call-screening assistant; nobody was reached and no message was left.",
      outcome: "OTHER",
      nextStep: null,
      requirement: {},
    };
  } else if (spoke && !engine.model.name.startsWith("fake")) {
    const prompts = loadVoicePrompts(engine.promptVersion);
    // The record is for the team, not the caller: always English (owner, 16 Dec), whatever
    // language the call was in.
    const language = "English";
    try {
      const response = await engine.model.generate({
        system: fill(prompts.afterCall, {
          companyName: org.name,
          language,
          facts: JSON.stringify(
            tools.filter((t) => t.ok).map((t) => ({ tool: t.name, result: t.output })),
          ).slice(0, 12_000),
          transcript: lines
            .map((l) => `${l.speaker}: ${l.text}`)
            .join("\n")
            .slice(0, 30_000),
        }),
        messages: [
          { role: "user", content: [{ type: "text", text: "Write the call record now." }] },
        ],
        tools: [],
        maxTokens: 800,
      });
      modelCost = estimateCostPaise(response.model, response.usage, engine.usdToInr);
      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => (b as { text: string }).text)
        .join("");
      const parsed = parseAfterCall(text);
      if (parsed) {
        // What happened on the call wins over the model's reading of it.
        record = {
          ...parsed,
          outcome:
            template.outcome === "VISIT_BOOKED" ? "VISIT_BOOKED" : (call.outcome ?? parsed.outcome),
        };
      }
    } catch (err) {
      engine.log?.warn?.({ err, callId }, "after-call summary failed; using the plain record");
    }
  }

  if (loadVoicePrompts(engine.promptVersion).callTracking) {
    const locale = turns.findLast((t) => t.speaker === "CALLER")?.locale ?? "en";
    record = onlyWhatWasSaid(record, lines, locale);
  }

  return db.withContext(sys, async (tx) => {
    // Claim the call: a second run (retry, two workers) stops here.
    const claimed = await tx.call.updateMany({
      where: { id: callId, afterCallDoneAt: null },
      data: {
        afterCallDoneAt: new Date(),
        summary: clean(record.summary),
        nextStep: clean(record.nextStep),
        outcome: record.outcome,
        modelMinor: { increment: modelCost },
      },
    });
    if (!claimed.count) return "SKIPPED";
    if (call.testMode) return "DONE";
    await writeCrm(tx, { orgId, call, record, contact });
    const minutes = billableMinutes(call);
    const after = await tx.call.findUniqueOrThrow({ where: { id: callId } });
    const total = after.telephonyMinor + after.sttMinor + after.ttsMinor + after.modelMinor;
    await emitEvent(tx, {
      type: "usage.recorded",
      organizationId: orgId,
      payload: {
        kind: "VOICE_MINUTES",
        sourceId: callId,
        quantity: minutes,
        costMinor: total.toString(),
      },
      actor: ACTOR,
    });
    await emitEvent(tx, {
      type: "call.after_call_done",
      organizationId: orgId,
      payload: { callId, outcome: record.outcome },
      actor: ACTOR,
    });
    return "DONE";
  });
}

/**
 * The record keeps only what the caller said (ADR 0096), and a budget only when they confirmed
 * it: the first one saved stays, so a misheard amount goes into the summary for a person.
 */
export function onlyWhatWasSaid(
  record: AfterCallOutput,
  lines: Line[],
  locale: string,
): AfterCallOutput {
  const requirement = { ...guardFacts(record.requirement, lines, locale).input };
  const { budgetMinRupees, budgetMaxRupees } = requirement;
  if (budgetMinRupees === undefined && budgetMaxRupees === undefined) {
    return { ...record, requirement };
  }
  if (budgetConfirmed({ budgetMinRupees, budgetMaxRupees }, lines)) {
    return { ...record, requirement };
  }
  delete requirement.budgetMinRupees;
  delete requirement.budgetMaxRupees;
  return {
    ...record,
    requirement,
    summary: `${record.summary} The budget was heard once and not confirmed: please check it with them.`,
  };
}

async function writeCrm(
  tx: TenantTx,
  input: {
    orgId: string;
    call: {
      id: string;
      contactId: string | null;
      enquiryId: string | null;
      purpose: "SERVICE" | "MARKETING" | null;
      direction: string;
      durationSeconds: number | null;
    };
    record: AfterCallOutput;
    contact: {
      id: string;
      ownerUserId: string | null;
      preferredLocale: string | null;
      name: string;
    } | null;
  },
) {
  const { orgId, call, record, contact } = input;
  if (!contact) return;
  // Requirement: only adds; a different value becomes a suggestion (sync rule 4).
  const enquiryId =
    call.enquiryId ??
    (
      await tx.enquiry.findFirst({
        where: { contactId: contact.id, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
        orderBy: { createdAt: "desc" },
      })
    )?.id ??
    null;
  const change = toRequirement(record.requirement);
  if (enquiryId && Object.keys(change).length) {
    try {
      await changeRequirement(tx, orgId, enquiryId, change, "AI_ADVISOR", ACTOR);
    } catch {
      // Someone saved a newer version meanwhile: their change stands.
    }
  }
  // Purpose and form of address: same rules as on the call (ADR 0076).
  if (enquiryId && record.requirement.purpose) {
    await learnEnquiryPurpose(tx, orgId, enquiryId, record.requirement.purpose, ACTOR);
  }
  if (record.requirement.formOfAddress) {
    await learnFormOfAddress(tx, orgId, contact.id, record.requirement.formOfAddress, ACTOR);
  }
  await tx.activity.create({
    data: {
      organizationId: orgId,
      type: "AUTOMATED_CALL",
      contactId: contact.id,
      enquiryId,
      body: clean(record.summary),
      metadata: {
        callId: call.id,
        outcome: record.outcome,
        direction: call.direction,
        durationSeconds: call.durationSeconds ?? 0,
      },
      channel: "CALL",
      purpose: call.purpose ?? "SERVICE",
    },
  });
  await updateRelationshipSummary(tx, {
    organizationId: orgId,
    contactId: contact.id,
    channel: "VOICE",
    summary: clean(record.summary) || "Call completed",
    nextStep: record.nextStep ? clean(record.nextStep) : null,
  });
  // A callback at the time the buyer chose (schedule_callback, ADR 0078) is already the next
  // step: no second "tomorrow" task for the same contact.
  const timedCallback = await tx.crmTask.findFirst({
    where: {
      contactId: contact.id,
      status: "OPEN",
      dueAt: { not: null },
      title: { startsWith: CALLBACK_TITLE_PREFIX },
    },
  });
  if (
    record.nextStep &&
    !timedCallback &&
    !["NOT_INTERESTED", "WRONG_NUMBER"].includes(record.outcome)
  ) {
    let owner = contact.ownerUserId;
    if (owner && !(await tx.membership.findFirst({ where: { userId: owner, status: "ACTIVE" } }))) {
      owner = null;
    }
    owner ??= await pickAssignee(tx, { locale: contact.preferredLocale });
    if (owner) {
      const tomorrow = new Date(
        `${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + 86_400_000))}T00:00:00Z`,
      );
      const title = `${clean(record.nextStep)} (${contact.name}, AI call)`.slice(0, 200);
      const exists = await tx.crmTask.findFirst({
        where: { contactId: contact.id, title, status: "OPEN" },
      });
      if (!exists) {
        await tx.crmTask.create({
          data: {
            organizationId: orgId,
            title,
            contactId: contact.id,
            ownerUserId: owner,
            dueDate: tomorrow,
            priority: record.outcome === "CALLBACK_REQUESTED" ? "HIGH" : "MEDIUM",
          },
        });
      }
    }
  }
}
