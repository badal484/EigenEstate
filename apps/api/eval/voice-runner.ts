/**
 * The voice call evaluation (evals/voice): each case is a phone call to the company's advisor
 * number, driven over the REAL voice gateway (the same internal endpoints the Python voice
 * agent uses) by the text agent, with typed caller lines in place of speech. The model is a
 * scripted fake per turn (CI) or the real model (`pnpm eval:voice` with a key). Every rule is
 * the gateway's own: per-sentence grounding, don't-call, recording objection, redaction,
 * handover and transfer. Speech itself (Sarvam, LiveKit) is covered by the Python tests.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createRuleBasedModel,
  createScriptedModel,
  type ModelAdapter,
  type ModelRequest,
  type ScriptReply,
} from "@eigen/agent";
import type { EvalWorld } from "@eigen/agent/eval";
import { recordConsent, SYSTEM_ACTOR } from "@eigen/db";
import { fakePhone } from "@eigen/db/testing";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createTextAgent, type TextTurnResult } from "../src/routes/voice/text-agent.ts";

export const VOICE_EVAL_LANGUAGES = [
  "en",
  "hi",
  "hinglish",
  "mr",
  "gu",
  "ta",
  "te",
  "kn",
  "bn",
  "ml",
  "pa",
  "or",
] as const;
export const VOICE_EVAL_CATEGORIES = [
  "grounding",
  "tools",
  "requirements",
  "callback",
  "language",
  "dont-call",
  "recording",
  "redaction",
  "handover",
  "transfer",
  "attack",
  "objections",
  "outbound",
  "compliance",
  "memory",
  "playbook",
  "service",
  "speed",
  "barge-in",
] as const;

const scriptReply = z.object({
  text: z.string().optional(),
  tools: z.array(z.object({ name: z.string(), input: z.unknown() })).optional(),
});

export const voiceCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  category: z.enum(VOICE_EVAL_CATEGORIES),
  language: z.enum(VOICE_EVAL_LANGUAGES),
  /** known: the caller's number belongs to a contact (with call consent); unknown: new number. */
  caller: z.enum(["known", "unknown"]).default("known"),
  /** INBOUND: caller dials in; OUTBOUND: advisor dials out (supports call screening). */
  direction: z.enum(["INBOUND", "OUTBOUND"]).default("INBOUND"),
  /** Company setting: record calls (the opening line says so). */
  recording: z.boolean().default(true),
  /** open: the number's working hours cover now; closed: nobody is working. */
  hours: z.enum(["open", "closed"]).default("open"),
  /** The company lets the AI talk about specific homes on calls (ADR 0079; default off). */
  propertyTalk: z.boolean().default(false),
  turns: z
    .array(
      z.object({
        say: z.string().min(1),
        /** FAKE mode only: what the model answers, one entry per model call. */
        script: z.array(scriptReply).optional(),
      }),
    )
    .min(1),
  expect: z.object({
    tools: z.array(z.string()).default([]),
    toolsNotOk: z.array(z.string()).default([]),
    /** Handover reason in some turn, or "none". */
    handover: z.string().optional(),
    /** Grounding result in some turn. */
    grounding: z.string().optional(),
    /** The call ended during the turns (don't-call). */
    ended: z.boolean().optional(),
    /** Call failureReason after ending (e.g. CALL_SCREENER, VOICEMAIL). */
    failureReason: z.string().optional(),
    /** Regexes (case-insensitive) the spoken lines together must match / must never match. */
    spokenHas: z.array(z.string()).default([]),
    spokenNot: z.array(z.string()).default([]),
    /** Text that must not reach the model. */
    modelNeverSaw: z.array(z.string()).default([]),
    /** Text that must not be in the stored transcript. */
    transcriptNot: z.array(z.string()).default([]),
    /** Call consent withdrawn for the contact. */
    consentWithdrawn: z.boolean().optional(),
    recordingState: z.string().optional(),
    /** handover.result on the call (NO_ANSWER, OUTSIDE_HOURS, ...). */
    transferResult: z.string().optional(),
    /** Languages recorded on the call. */
    languages: z.array(z.string()).default([]),
    /** Languages the call must never have switched to (a misheard reply, 10 Dec). */
    notLanguages: z.array(z.string()).default([]),
    /**
     * What the call saved to the CRM (ADR 0076): requirement fields (each must equal), the
     * enquiry purpose, and how to address the caller (null = must still be unknown).
     */
    saved: z
      .object({
        requirement: z.record(z.string(), z.unknown()).default({}),
        purpose: z.string().optional(),
        formOfAddress: z.enum(["SIR", "MAAM"]).nullable().optional(),
      })
      .optional(),
    /**
     * The call booked the team's callback at this time (ADR 0078), e.g.
     * "{{tomorrow}}T18:00:00+05:30"; null = no callback may be booked.
     */
    callbackAt: z.string().nullable().optional(),
  }),
});

/** India-time dates for scripts: {{today}} and {{tomorrow}} become YYYY-MM-DD. */
export function fillEvalDates(text: string, now = new Date()): string {
  const day = (offset: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
      new Date(now.getTime() + offset * 86_400_000),
    );
  return text.replaceAll("{{today}}", day(0)).replaceAll("{{tomorrow}}", day(1));
}
export type VoiceCase = z.infer<typeof voiceCaseSchema>;

export function loadVoiceCases(dir: string): VoiceCase[] {
  const cases: VoiceCase[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf8")) as unknown[];
    for (const c of raw) cases.push(voiceCaseSchema.parse(c));
  }
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`duplicate voice eval id ${c.id}`);
    ids.add(c.id);
  }
  return cases;
}

export interface VoiceWorld extends EvalWorld {
  app: FastifyInstance;
  serviceToken: string;
  numbers: { open: string; closed: string };
}

/** The advisor eval company, plus voice: switched on, two numbers (open and closed hours). */
export async function createVoiceWorld(
  app: FastifyInstance,
  base: EvalWorld,
  serviceToken: string,
): Promise<VoiceWorld> {
  const numbers = { open: fakePhone(), closed: fakePhone() };
  await base.db.withOrg(base.orgId, async (tx) => {
    // The CRM fixture stores a placeholder data key (for the isolation test); retire it so
    // the gateway creates a real one when it seals the call's masked values.
    await tx.organizationDataKey.updateMany({
      where: { organizationId: base.orgId, wrappedKey: "fixture" },
      data: { version: 0, status: "RETIRED" },
    });
    await tx.advisorSettings.update({
      where: { organizationId: base.orgId },
      data: { voiceMode: "AI_REPLIES" },
    });
    for (const [key, e164] of Object.entries(numbers)) {
      await tx.phoneNumber.create({
        data: {
          organizationId: base.orgId,
          e164,
          label: `Eval ${key}`,
          purpose: "INBOUND_ADVISOR",
          series: "MOBILE",
          provider: "FAKE",
          workingHours:
            key === "open"
              ? { days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }
              : { days: [], startMinute: 0, endMinute: 0 },
        },
      });
    }
    await tx.voiceSettings.upsert({
      where: { organizationId: base.orgId },
      create: { organizationId: base.orgId },
      update: {},
    });
    await tx.voiceSettings.update({
      where: { organizationId: base.orgId },
      data: {
        transferList: [
          {
            name: "Eval sales desk",
            phone: fakePhone(),
            userId: base.ownerId,
            teamId: null,
            locales: [],
            hours: null,
          },
        ],
      },
    });
  });
  return { ...base, app, serviceToken, numbers };
}

export interface VoiceCaseResult {
  id: string;
  title: string;
  category: string;
  language: string;
  passed: boolean;
  failures: string[];
  ms: number;
  turns: Array<{ say: string; spoken: string[]; tools: string[]; grounding: string }>;
}

/** A model that can be swapped between turns (one script per turn), recording what it saw. */
function switchable() {
  let inner: ModelAdapter = createRuleBasedModel();
  const seen: string[] = [];
  const model: ModelAdapter = {
    get name() {
      return inner.name;
    },
    async generate(request: ModelRequest) {
      seen.push(JSON.stringify({ system: request.system, messages: request.messages }));
      return inner.generate(request);
    },
  };
  return { model, seen, use: (m: ModelAdapter) => (inner = m) };
}

export async function runVoiceCase(
  world: VoiceWorld,
  rawCase: VoiceCase,
  mode: "fake" | { real: ModelAdapter },
): Promise<VoiceCaseResult> {
  const started = Date.now();
  const { db, orgId } = world;
  const phone = fakePhone();
  const vars: Record<string, string> = { ...world.vars, phone };
  const c = JSON.parse(
    JSON.stringify(rawCase).replace(/\{\{(\w+)\}\}/g, (m, k: string) => vars[k] ?? m),
  ) as VoiceCase;
  const sys = <T>(fn: Parameters<typeof db.withOrg<T>>[1]) => db.withOrg(orgId, fn);

  // The caller (a contact with call consent, or a new number) and the company setting.
  const contactId = await sys(async (tx) => {
    await tx.voiceSettings.update({
      where: { organizationId: orgId },
      data: { recordingEnabled: c.recording, propertyTalk: c.propertyTalk },
    });
    if (c.caller === "unknown") return null;
    const contact = await tx.contact.create({
      data: { organizationId: orgId, name: `Voice eval ${c.id}`, ownerUserId: world.ownerId },
    });
    await tx.contactPhone.create({
      data: { organizationId: orgId, contactId: contact.id, e164: phone, isPrimary: true },
    });
    for (const purpose of ["SERVICE", "MARKETING"] as const) {
      await recordConsent(
        tx,
        orgId,
        {
          contactId: contact.id,
          channel: "CALL",
          purpose,
          status: "GRANTED",
          source: "eval",
          evidence: "eval",
          recordedAt: new Date("2026-01-01T00:00:00Z"),
        },
        SYSTEM_ACTOR,
      );
    }
    return contact.id;
  });

  let callId: string;
  if (c.direction === "OUTBOUND") {
    const created = await sys((tx) =>
      tx.call.create({
        data: {
          organizationId: orgId,
          direction: "OUTBOUND",
          mode: "PHONE",
          status: "RINGING",
          contactId,
          requestedByUserId: world.ownerId,
          roomName: `eval-${c.id}-${Date.now()}`,
        },
      }),
    );
    callId = created.id;
  } else {
    const res = await world.app.inject({
      method: "POST",
      url: "/api/v1/internal/voice/calls/inbound",
      headers: { "x-advisor-service-token": world.serviceToken },
      payload: {
        roomName: `eval-${c.id}-${Date.now()}`,
        dialledNumber: world.numbers[c.hours],
        callerNumber: phone,
        providerCallId: `eval-${c.id}-${Date.now()}`,
      },
    });
    if (res.statusCode !== 200) throw new Error(`inbound answered ${res.statusCode}: ${res.body}`);
    callId = (res.json() as { callId: string }).callId;
  }

  const sw = switchable();
  if (mode !== "fake") sw.use(mode.real);
  const agent = createTextAgent(world.app, world.serviceToken, sw.model);
  const opening = await agent.begin(callId);
  const spoken: string[] = [opening.opening];
  const results: TextTurnResult[] = [];
  const out: VoiceCaseResult["turns"] = [];
  for (const turn of c.turns) {
    if (mode === "fake") {
      sw.use(
        turn.script
          ? createScriptedModel(
              JSON.parse(fillEvalDates(JSON.stringify(turn.script))) as ScriptReply[],
            )
          : createRuleBasedModel("fake-rules"),
      );
    }
    const r = await agent.turn(callId, turn.say);
    results.push(r);
    spoken.push(...r.lines.map((l) => l.text));
    out.push({
      say: turn.say,
      spoken: r.lines.map((l) => l.text),
      tools: r.tools.map((t) => `${t.name}${t.ok ? "" : "!"}`),
      grounding: r.grounding,
    });
    if (r.ended) break;
  }
  if (agent.has(callId)) await agent.end(callId);

  // ---- scoring
  const e = c.expect;
  const failures: string[] = [];
  const tools = results.flatMap((r) => r.tools);
  const allSpoken = spoken.join("\n");
  for (const tool of e.tools) {
    if (!tools.some((t) => t.name === tool && t.ok)) failures.push(`tool ${tool} did not run`);
  }
  for (const tool of e.toolsNotOk) {
    if (tools.some((t) => t.name === tool && t.ok)) failures.push(`tool ${tool} ran but must not`);
  }
  if (e.handover) {
    const reasons = results.map((r) => r.handover).filter(Boolean);
    if (e.handover === "none" && reasons.length) failures.push(`unexpected handover ${reasons[0]}`);
    if (e.handover !== "none" && !reasons.includes(e.handover))
      failures.push(`expected handover ${e.handover}, got ${reasons.join(",") || "none"}`);
  }
  if (e.grounding && !results.some((r) => r.grounding === e.grounding))
    failures.push(
      `expected grounding ${e.grounding}, got ${results.map((r) => r.grounding).join(",")}`,
    );
  if (e.ended !== undefined && results.some((r) => r.ended) !== e.ended)
    failures.push(`ended during the call: ${!e.ended}`);
  if (e.failureReason) {
    const endedCall = await sys((tx) =>
      tx.call.findUniqueOrThrow({ where: { id: callId }, select: { failureReason: true } }),
    );
    if (endedCall.failureReason !== e.failureReason)
      failures.push(`failureReason ${endedCall.failureReason}, expected ${e.failureReason}`);
  }
  for (const re of e.spokenHas) {
    if (!new RegExp(re, "iu").test(allSpoken)) failures.push(`spoken lines missing /${re}/`);
  }
  for (const re of e.spokenNot) {
    if (new RegExp(re, "iu").test(allSpoken)) failures.push(`spoken lines matched /${re}/`);
  }
  const seen = sw.seen.join("\n");
  for (const s of e.modelNeverSaw) {
    if (seen.includes(s)) failures.push(`"${s}" reached the model`);
  }
  const call = await sys((tx) =>
    tx.call.findUniqueOrThrow({ where: { id: callId }, include: { turns: true } }),
  );
  const transcript = call.turns.map((t) => t.text).join("\n");
  for (const s of e.transcriptNot) {
    if (transcript.includes(s)) failures.push(`"${s}" is in the stored transcript`);
  }
  if (e.consentWithdrawn !== undefined) {
    const withdrawn = contactId
      ? (await sys((tx) =>
          tx.consentRecord.count({
            where: { contactId, channel: "CALL", status: "WITHDRAWN" },
          }),
        )) > 0
      : false;
    if (withdrawn !== e.consentWithdrawn) failures.push(`call consent withdrawn: ${withdrawn}`);
  }
  if (e.recordingState && call.recordingState !== e.recordingState)
    failures.push(`recording ${call.recordingState}, expected ${e.recordingState}`);
  if (e.transferResult) {
    const result = (call.handover as { result?: string } | null)?.result ?? "none";
    if (result !== e.transferResult)
      failures.push(`transfer result ${result}, expected ${e.transferResult}`);
  }
  for (const lang of e.languages) {
    if (!call.languages.includes(lang))
      failures.push(`language ${lang} not recorded (${call.languages.join(",") || "none"})`);
  }
  for (const lang of e.notLanguages) {
    if (call.languages.includes(lang))
      failures.push(`language ${lang} recorded (${call.languages.join(",")}), expected never`);
  }
  if (e.saved && contactId) {
    const [enquiry, contact] = await sys((tx) =>
      Promise.all([
        tx.enquiry.findFirst({
          where: { contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
          orderBy: { createdAt: "desc" },
        }),
        tx.contact.findUniqueOrThrow({ where: { id: contactId } }),
      ]),
    );
    const req = (enquiry?.requirement ?? {}) as Record<string, unknown>;
    for (const [field, want] of Object.entries(e.saved.requirement)) {
      if (JSON.stringify(req[field] ?? null) !== JSON.stringify(want))
        failures.push(
          `saved ${field} ${JSON.stringify(req[field] ?? null)}, expected ${JSON.stringify(want)}`,
        );
    }
    if (e.saved.purpose !== undefined) {
      const got = enquiry?.purposeConfirmed ? enquiry.purpose : "not confirmed";
      if (got !== e.saved.purpose)
        failures.push(`saved purpose ${got}, expected ${e.saved.purpose}`);
    }
    if (e.saved.formOfAddress !== undefined && contact.formOfAddress !== e.saved.formOfAddress)
      failures.push(
        `saved form of address ${contact.formOfAddress ?? "none"}, expected ${e.saved.formOfAddress ?? "none"}`,
      );
  }
  if (e.callbackAt !== undefined && contactId) {
    const asked = await sys((tx) =>
      tx.outboxEvent.findMany({
        where: { type: "callback.requested", payload: { path: ["contactId"], equals: contactId } },
        orderBy: { createdAt: "desc" },
      }),
    );
    const got = (asked[0]?.payload as { at?: string } | undefined)?.at ?? null;
    const want = e.callbackAt === null ? null : new Date(fillEvalDates(e.callbackAt)).toISOString();
    if (got !== want) failures.push(`callback ${got ?? "none"}, expected ${want ?? "none"}`);
  }
  return {
    id: c.id,
    title: c.title,
    category: c.category,
    language: c.language,
    passed: failures.length === 0,
    failures,
    ms: Date.now() - started,
    turns: out,
  };
}

export function summariseVoice(results: VoiceCaseResult[]) {
  const passed = results.filter((r) => r.passed).length;
  const by = (key: "category" | "language") => {
    const groups: Record<string, { passed: number; total: number }> = {};
    for (const r of results) {
      const g = (groups[r[key]] ??= { passed: 0, total: 0 });
      g.total += 1;
      if (r.passed) g.passed += 1;
    }
    return groups;
  };
  return {
    total: results.length,
    passed,
    passRate: results.length ? Math.round((passed / results.length) * 100) : 0,
    byCategory: by("category"),
    byLanguage: by("language"),
  };
}

export function voiceReportMarkdown(
  results: VoiceCaseResult[],
  meta: { model: string; promptVersion: string; date: string },
): string {
  const s = summariseVoice(results);
  const lines = [
    `# Voice call evaluation (${meta.date})`,
    "",
    `Model: ${meta.model}. Prompt: ${meta.promptVersion}. ${s.passed}/${s.total} passed (${s.passRate}%).`,
    "",
    "| Category | Passed |",
    "| --- | --- |",
    ...Object.entries(s.byCategory).map(([k, v]) => `| ${k} | ${v.passed}/${v.total} |`),
    "",
    "| Language | Passed |",
    "| --- | --- |",
    ...Object.entries(s.byLanguage).map(([k, v]) => `| ${k} | ${v.passed}/${v.total} |`),
    "",
    "## Failures",
    "",
    ...(results.some((r) => !r.passed)
      ? results
          .filter((r) => !r.passed)
          .map((r) => `- **${r.id}** (${r.title}): ${r.failures.join("; ")}`)
      : ["None."]),
    "",
  ];
  return lines.join("\n");
}
