import {
  forSpeaker,
  isReplayableTag,
  loadVoicePrompts,
  speechSample,
  voicePhrase,
} from "@eigen/agent";
import { parseByteRange } from "../../lib/byte-range.ts";
import {
  canContact,
  checkEntitlement,
  emitEvent,
  getVoiceSettings,
  type TenantTx,
} from "@eigen/db";
import { Prisma, type Call, type PhoneNumber } from "@prisma/client";
import {
  AppError,
  callDetailSchema,
  callListQuerySchema,
  callSummarySchema,
  canCallResultSchema,
  resolveVoice,
  DEFAULT_ADVISOR_NAME,
  speakingName,
  voiceGender,
  ErrorCode,
  LOCALE_CODES,
  NUMBER_SERIES,
  okSchema,
  PHONE_NUMBER_PROVIDERS,
  PHONE_NUMBER_PURPOSES,
  PHONE_NUMBER_STATUSES,
  phoneNumberSchema,
  purposeForCall,
  type QualityBreakdown,
  seriesFits,
  VOICE_LATENCY_TARGETS,
  replayCaseSchema,
  summarizeQuality,
  voiceHealthSchema,
  voiceQualitySchema,
  voiceSettingsBodySchema,
  voiceSettingsSchema,
  workingHoursSchema,
} from "@eigen/shared";
import type { FastifyInstance } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { createTextAgent, type TextAgent } from "./text-agent.ts";

const tags = ["voice"];
const PAGE_SIZE = 50;

const json = (v: unknown) => JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue;

/** The phone number body without the cross-field rule, so the rule can answer with its own code. */
const numberBody = z.object({
  e164: z.string().regex(/^\+[1-9]\d{7,14}$/),
  label: z.string().trim().max(60).nullable().default(null),
  purpose: z.enum(PHONE_NUMBER_PURPOSES),
  series: z.enum(NUMBER_SERIES),
  provider: z.enum(PHONE_NUMBER_PROVIDERS),
  status: z.enum(PHONE_NUMBER_STATUSES).default("ACTIVE"),
  /** Declared to the telecom provider for automated (AI) calls (TCCCPR 2026). */
  a2pDeclared: z.boolean().default(false),
  greeting: z.partialRecord(z.enum(LOCALE_CODES), z.string().trim().max(300)).default({}),
  workingHours: workingHoursSchema.nullable().default(null),
  /** For PLIVO_COMPANY: the company's own Plivo connection (Settings > Channels). */
  connectionId: z.uuid().nullable().default(null),
});

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}

export const callTotalMinor = (c: Call) =>
  c.telephonyMinor + c.sttMinor + c.ttsMinor + c.modelMinor;

export const voiceManageRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    let textAgent: TextAgent | null = null;
    const agent = () => {
      textAgent ??= createTextAgent(
        app as unknown as FastifyInstance,
        env.ADVISOR_SERVICE_TOKEN,
        ctx.advisor.model,
      );
      return textAgent;
    };
    const usingFakeSpeech = () =>
      env.VOICE_SPEECH_PROVIDER === "fake" ||
      (env.VOICE_SPEECH_PROVIDER === "auto" && !env.SARVAM_API_KEY);

    // ------------------------------------------------------------------ settings

    const settingsView = async (tx: TenantTx, orgId: string) => {
      const v = await getVoiceSettings(tx, orgId);
      return {
        voices: Object.fromEntries(
          Object.entries((v.voices ?? {}) as Record<string, string>).map(([l, name]) => [
            l,
            resolveVoice(l, name),
          ]),
        ),
        openingLine: (v.openingLine ?? {}) as Record<string, string>,
        recordingEnabled: v.recordingEnabled,
        recordingNotice: v.recordingNotice,
        recordingRetentionDays: v.recordingRetentionDays,
        maxCallMinutes: v.maxCallMinutes,
        silencePromptSeconds: v.silencePromptSeconds,
        silenceMaxPrompts: v.silenceMaxPrompts,
        pronunciations: (v.pronunciations ?? []) as Array<{ term: string; say: string }>,
        transferList: z.array(z.any()).catch([]).parse(v.transferList),
        speechSpeed: v.speechSpeed ?? 1.0,
        speechWarmth: (v.speechWarmth as "calm" | "warm" | "energetic") ?? "warm",
        vadSensitivity: (v.vadSensitivity as "low" | "normal" | "high") ?? "normal",
        noiseProfile: (v.noiseProfile as "quiet" | "phone" | "noisy") ?? "phone",
        propertyTalk: v.propertyTalk,
        fillers: loadVoicePrompts(ctx.advisor.promptVersion).fillers,
        usingFakeSpeech: usingFakeSpeech(),
        liveKitConfigured: ctx.voiceRooms.configured,
      };
    };

    app.get(
      "/voice/settings",
      {
        schema: { tags, summary: "Voice advisor settings", response: { 200: voiceSettingsSchema } },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, (tx) => settingsView(tx, m.orgId));
      },
    );

    app.get(
      "/voice/settings/sample",
      {
        schema: {
          tags,
          summary:
            "Play sample: the opening line in one language and voice (Sarvam or Plivo Koyal when keys are set, otherwise a placeholder tone)",
          querystring: z.object({
            locale: z.enum(LOCALE_CODES),
            voice: z.string().trim().min(1).max(60),
          }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "voice.manage");
        const prompts = loadVoicePrompts(ctx.advisor.promptVersion);
        const voice = resolveVoice(req.query.locale, req.query.voice);
        // The sample speaks as the voice's person: a male voice says "बोल रहा हूँ" (and a name
        // that fits it while the built-in "Asha" is set).
        const text = forSpeaker(
          voicePhrase(prompts, "openingNoRecording", req.query.locale, {
            name: speakingName(DEFAULT_ADVISOR_NAME, voice),
            company: m.organization.name,
          }),
          req.query.locale,
          voiceGender(voice),
        );
        try {
          const sample = await speechSample({
            text,
            locale: req.query.locale,
            voice,
            sarvamApiKey: env.SARVAM_API_KEY ?? "",
            plivo: { authId: env.PLIVO_AUTH_ID ?? "", authToken: env.PLIVO_AUTH_TOKEN ?? "" },
          });
          return reply
            .header("content-type", "audio/wav")
            .header("cache-control", "private, max-age=600")
            .header("x-speech-provider", sample.provider)
            .send(sample.wav);
        } catch {
          req.log.warn("voice sample failed");
          throw new AppError(ErrorCode.VOICE_NOT_CONFIGURED);
        }
      },
    );

    app.put(
      "/voice/settings",
      {
        schema: {
          tags,
          summary: "Change the voice advisor settings",
          body: voiceSettingsBodySchema,
          response: { 200: voiceSettingsSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        const b = req.body;
        return db.withMember(m, async (tx) => {
          await getVoiceSettings(tx, m.orgId);
          await tx.voiceSettings.update({
            where: { organizationId: m.orgId },
            data: {
              // A voice that does not speak that language is stored as its default.
              voices: json(
                Object.fromEntries(
                  Object.entries(b.voices).map(([l, name]) => [l, resolveVoice(l, name)]),
                ),
              ),
              openingLine: json(b.openingLine),
              recordingEnabled: b.recordingEnabled,
              recordingNotice: b.recordingNotice,
              recordingRetentionDays: b.recordingRetentionDays,
              maxCallMinutes: b.maxCallMinutes,
              silencePromptSeconds: b.silencePromptSeconds,
              silenceMaxPrompts: b.silenceMaxPrompts,
              pronunciations: json(b.pronunciations),
              transferList: json(b.transferList),
              speechSpeed: b.speechSpeed,
              speechWarmth: b.speechWarmth,
              vadSensitivity: b.vadSensitivity,
              noiseProfile: b.noiseProfile,
              propertyTalk: b.propertyTalk,
            },
          });
          await emitEvent(tx, {
            type: "voice.settings_updated",
            organizationId: m.orgId,
            payload: {},
            actor: actorOf(m.auth),
          });
          return settingsView(tx, m.orgId);
        });
      },
    );

    app.post(
      "/voice/settings/preview",
      {
        schema: {
          tags,
          summary: "Preview a voice and speech settings in a chosen language",
          body: z.object({
            locale: z.string().min(2).max(10).default("en"),
            voice: z.string().min(1).max(60).optional(),
            speed: z.number().min(0.75).max(1.3).default(1.0),
            warmth: z.enum(["calm", "warm", "energetic"]).default("warm"),
          }),
          response: {
            200: z.object({
              locale: z.string(),
              voice: z.string(),
              sampleText: z.string(),
              provider: z.enum(["sarvam", "fake"]),
              speed: z.number(),
              warmth: z.string(),
            }),
          },
        },
      },
      async (req) => {
        requireMember(req, "voice.manage");
        const { locale, voice, speed, warmth } = req.body;
        const sampleByLocale: Record<string, string> = {
          en: "Hello, I am Priya, the AI property advisor. How can I help you find the right home today?",
          hi: "नमस्ते, मैं प्रिया बोल रही हूँ, आपकी एआई प्रॉपर्टी एडवाइज़र। आज मैं आपकी किस प्रकार सहायता कर सकती हूँ?",
        };
        return {
          locale,
          voice: resolveVoice(locale, voice),
          sampleText: sampleByLocale[locale] ?? sampleByLocale.en!,
          provider: usingFakeSpeech() ? ("fake" as const) : ("sarvam" as const),
          speed,
          warmth,
        };
      },
    );

    // ------------------------------------------------------------------ phone numbers

    const numberView = async (tx: TenantTx, n: PhoneNumber) => {
      const since = new Date(Date.now() - 7 * 86_400_000);
      const [calls, failed, last] = await Promise.all([
        tx.call.count({ where: { phoneNumberId: n.id, createdAt: { gte: since } } }),
        tx.call.count({
          where: { phoneNumberId: n.id, createdAt: { gte: since }, status: "FAILED" },
        }),
        tx.call.findFirst({ where: { phoneNumberId: n.id }, orderBy: { createdAt: "desc" } }),
      ]);
      return {
        id: n.id,
        e164: n.e164,
        label: n.label,
        purpose: n.purpose,
        series: n.series,
        provider: n.provider,
        status: n.status,
        greeting: (n.greeting ?? {}) as Record<string, string>,
        workingHours: workingHoursSchema.nullable().catch(null).parse(n.workingHours),
        a2pDeclared: n.a2pDeclaredAt !== null,
        health: { calls, failed, lastCallAt: last?.createdAt.toISOString() ?? null },
        createdAt: n.createdAt.toISOString(),
      };
    };

    async function checkNumber(tx: TenantTx, b: z.infer<typeof numberBody>) {
      if (!seriesFits(b.purpose, b.series)) throw new AppError(ErrorCode.NUMBER_SERIES_MISMATCH);
      if (b.provider === "PLIVO_COMPANY") {
        const c = b.connectionId
          ? await tx.channelConnection.findUnique({ where: { id: b.connectionId } })
          : null;
        if (!c || c.provider !== "PLIVO") throw new AppError(ErrorCode.VALIDATION_FAILED);
      }
      if (b.provider === "FAKE" && env.NODE_ENV === "production") {
        throw new AppError(ErrorCode.VALIDATION_FAILED);
      }
    }
    const inUse = (e: unknown) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new AppError(ErrorCode.NUMBER_IN_USE);
      }
      if (String(e).includes("phone_numbers_series_check")) {
        throw new AppError(ErrorCode.NUMBER_SERIES_MISMATCH);
      }
      throw e;
    };

    app.get(
      "/voice/numbers",
      {
        schema: {
          tags,
          summary: "The company's phone numbers for the voice advisor",
          response: { 200: z.object({ items: z.array(phoneNumberSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const rows = await tx.phoneNumber.findMany({ orderBy: { createdAt: "asc" } });
          return { items: await Promise.all(rows.map((n) => numberView(tx, n))) };
        });
      },
    );

    app.post(
      "/voice/numbers",
      {
        schema: {
          tags,
          summary:
            "Add a phone number (the series must fit its purpose: 140 for promotional calls)",
          body: numberBody,
          response: { 200: phoneNumberSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        const b = req.body;
        return db
          .withMember(m, async (tx) => {
            await checkNumber(tx, b);
            const n = await tx.phoneNumber.create({
              data: {
                organizationId: m.orgId,
                e164: b.e164,
                label: b.label,
                purpose: b.purpose,
                series: b.series,
                provider: b.provider,
                status: b.status,
                greeting: json(b.greeting),
                workingHours: b.workingHours ? json(b.workingHours) : Prisma.JsonNull,
                connectionId: b.connectionId,
                a2pDeclaredAt: b.a2pDeclared ? new Date() : null,
              },
            });
            await emitEvent(tx, {
              type: "voice.number_changed",
              organizationId: m.orgId,
              payload: { phoneNumberId: n.id, change: "ADDED" },
              actor: actorOf(m.auth),
            });
            return numberView(tx, n);
          })
          .catch(inUse);
      },
    );

    app.put(
      "/voice/numbers/:id",
      {
        schema: {
          tags,
          summary: "Change a phone number",
          params: z.object({ id: z.uuid() }),
          body: numberBody,
          response: { 200: phoneNumberSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        const b = req.body;
        return db
          .withMember(m, async (tx) => {
            const before = found(await tx.phoneNumber.findUnique({ where: { id: req.params.id } }));
            await checkNumber(tx, b);
            const n = await tx.phoneNumber.update({
              where: { id: req.params.id },
              data: {
                e164: b.e164,
                label: b.label,
                purpose: b.purpose,
                series: b.series,
                provider: b.provider,
                status: b.status,
                greeting: json(b.greeting),
                workingHours: b.workingHours ? json(b.workingHours) : Prisma.JsonNull,
                connectionId: b.connectionId,
                // Keeps the first declaration date while it stays declared.
                a2pDeclaredAt: b.a2pDeclared ? (before.a2pDeclaredAt ?? new Date()) : null,
              },
            });
            await emitEvent(tx, {
              type: "voice.number_changed",
              organizationId: m.orgId,
              payload: { phoneNumberId: n.id, change: "UPDATED" },
              actor: actorOf(m.auth),
            });
            return numberView(tx, n);
          })
          .catch(inUse);
      },
    );

    app.delete(
      "/voice/numbers/:id",
      {
        schema: {
          tags,
          summary: "Remove a phone number (its past calls stay)",
          params: z.object({ id: z.uuid() }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        await db.withMember(m, async (tx) => {
          found(await tx.phoneNumber.findUnique({ where: { id: req.params.id } }));
          await tx.phoneNumber.delete({ where: { id: req.params.id } });
          await emitEvent(tx, {
            type: "voice.number_changed",
            organizationId: m.orgId,
            payload: { phoneNumberId: req.params.id, change: "REMOVED" },
            actor: actorOf(m.auth),
          });
        });
        return { ok: true as const };
      },
    );

    // ------------------------------------------------------------------ calls

    const summaryView = (c: Call & { contact: { id: string; name: string } | null }) => ({
      id: c.id,
      direction: c.direction,
      mode: c.mode,
      status: c.status,
      outcome: c.outcome,
      failureReason: c.failureReason ?? null,
      fromNumber: c.fromNumber,
      toNumber: c.toNumber,
      contact: c.contact ? { id: c.contact.id, name: c.contact.name } : null,
      phoneNumberId: c.phoneNumberId,
      startedAt: (c.startedAt ?? c.createdAt).toISOString(),
      durationSeconds: c.durationSeconds,
      languages: c.languages,
      testMode: c.testMode,
      costMinor: callTotalMinor(c).toString(),
      qualityScore: c.qualityScore ?? null,
      needsCoaching: c.needsCoaching ?? false,
    });

    /** Contact names for calls (only contacts this person may see). */
    async function withContacts(tx: TenantTx, rows: Call[]) {
      const ids = [...new Set(rows.map((r) => r.contactId).filter((v): v is string => !!v))];
      const contacts = ids.length
        ? await tx.contact.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true },
          })
        : [];
      const byId = new Map(contacts.map((c) => [c.id, c]));
      return rows.map((r) => ({
        ...r,
        contact: r.contactId ? (byId.get(r.contactId) ?? null) : null,
      }));
    }

    app.get(
      "/voice/calls",
      {
        schema: {
          tags,
          summary: "Calls with the voice advisor (newest first, 50 per page)",
          querystring: callListQuerySchema,
          response: {
            200: z.object({
              items: z.array(callSummarySchema),
              total: z.number().int(),
              page: z.number().int(),
              pageSize: z.number().int(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        const q = req.query;
        const where: Prisma.CallWhereInput = {
          ...(q.direction ? { direction: q.direction } : {}),
          ...(q.outcome ? { outcome: q.outcome } : {}),
          ...(q.phoneNumberId ? { phoneNumberId: q.phoneNumberId } : {}),
          ...(q.contactId ? { contactId: q.contactId } : {}),
          ...(q.testMode ? { testMode: q.testMode === "true" } : {}),
          ...(q.from || q.to
            ? {
                createdAt: {
                  ...(q.from ? { gte: new Date(`${q.from}T00:00:00+05:30`) } : {}),
                  ...(q.to
                    ? { lt: new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 86_400_000) }
                    : {}),
                },
              }
            : {}),
        };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.call.findMany({
              where,
              orderBy: { createdAt: "desc" },
              skip: (q.page - 1) * PAGE_SIZE,
              take: PAGE_SIZE,
            }),
            tx.call.count({ where }),
          ]);
          return {
            items: (await withContacts(tx, rows)).map(summaryView),
            total,
            page: q.page,
            pageSize: PAGE_SIZE,
          };
        });
      },
    );

    async function detail(tx: TenantTx, id: string) {
      const [c] = await withContacts(tx, [found(await tx.call.findUnique({ where: { id } }))]);
      if (!c) throw new AppError(ErrorCode.NOT_FOUND);
      const [turns, uses] = await Promise.all([
        tx.callTurn.findMany({ where: { callId: id }, orderBy: { seq: "asc" } }),
        tx.callToolUse.findMany({ where: { callId: id }, orderBy: { createdAt: "asc" } }),
      ]);
      // A tool belongs to the first agent line after it ran.
      const toolsFor = new Map<number, Array<{ name: string; ok: boolean; ms: number }>>();
      let u = 0;
      for (const t of turns) {
        if (t.speaker !== "AGENT") continue;
        const list: Array<{ name: string; ok: boolean; ms: number }> = [];
        while (u < uses.length && uses[u]!.createdAt <= t.createdAt) {
          list.push({ name: uses[u]!.name, ok: uses[u]!.ok, ms: uses[u]!.durationMs });
          u++;
        }
        toolsFor.set(t.seq, list);
      }
      const h = c.handover as { reason?: string; target?: string | null; result?: string } | null;
      const measured = turns.filter((t) => t.speaker === "CALLER" && t.hearingWords !== null);
      const hearing = measured.length
        ? {
            lines: measured.length,
            words: measured.reduce((n, t) => n + (t.hearingWords ?? 0), 0),
            edits: measured.reduce((n, t) => n + (t.hearingEdits ?? 0), 0),
          }
        : null;
      return {
        ...summaryView(c),
        endedAt: c.endedAt?.toISOString() ?? null,
        summary: c.summary,
        nextStep: c.nextStep,
        recordingState: c.recordingState,
        hasRecording: Boolean(c.recordingKey),
        transcript: turns.map((t) => ({
          seq: t.seq,
          speaker: t.speaker,
          text: t.text,
          locale: t.locale,
          atMs: t.atMs,
          metrics:
            t.speaker === "AGENT"
              ? {
                  endOfSpeechMs: t.endOfSpeechMs,
                  turnDecisionMs: t.turnDecisionMs,
                  sttFinalMs: t.sttFinalMs,
                  llmFirstTokenMs: t.llmFirstTokenMs,
                  groundingMs: t.groundingMs,
                  ttsFirstAudioMs: t.ttsFirstAudioMs,
                  networkMs: t.networkMs,
                  callerSideMs: t.callerSideMs,
                  totalMs: t.totalMs,
                }
              : null,
          grounding: t.grounding,
          playbookStage: t.playbookStage ?? null,
          bargeIn: t.bargeIn ?? false,
          tools: toolsFor.get(t.seq) ?? [],
        })),
        handover: h?.reason
          ? { reason: h.reason, target: h.target ?? null, result: h.result ?? "UNKNOWN" }
          : null,
        cost: {
          telephonyMinor: c.telephonyMinor.toString(),
          sttMinor: c.sttMinor.toString(),
          ttsMinor: c.ttsMinor.toString(),
          modelMinor: c.modelMinor.toString(),
          totalMinor: callTotalMinor(c).toString(),
        },
        failureReason: c.failureReason,
        afterCallDone: Boolean(c.afterCallDoneAt),
        advisorSessionId: c.advisorSessionId,
        playbookGoal: c.playbookGoal ?? null,
        playbookStage: c.playbookStage ?? null,
        briefing: (c.briefing as Record<string, unknown> | null) ?? null,
        qualityScore: c.qualityScore ?? null,
        qualityBreakdown: (c.qualityBreakdown as QualityBreakdown | null) ?? null,
        coachingNotes: c.coachingNotes ?? null,
        needsCoaching: c.needsCoaching ?? false,
        latencyP50Ms: c.latencyP50Ms ?? null,
        latencyP95Ms: c.latencyP95Ms ?? null,
        hearing,
      };
    }

    app.get(
      "/voice/calls/:id",
      {
        schema: {
          tags,
          summary: "One call: transcript, tools, speed, cost and the after-call summary",
          params: z.object({ id: z.uuid() }),
          response: { 200: callDetailSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, (tx) => detail(tx, req.params.id));
      },
    );

    app.get(
      "/voice/calls/:id/recording",
      {
        schema: {
          tags,
          summary: "Play a call recording (decrypted only for people who can see the call)",
          params: z.object({ id: z.uuid() }),
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "voice.calls.view");
        const audio = await db.withMember(m, async (tx) => {
          const c = found(await tx.call.findUnique({ where: { id: req.params.id } }));
          if (!c.recordingKey) throw new AppError(ErrorCode.RECORDING_UNAVAILABLE);
          const obj = await ctx.storage.getObject(c.recordingKey);
          if (!obj) throw new AppError(ErrorCode.RECORDING_UNAVAILABLE);
          const b64 = await ctx.encryption.decrypt(tx, m.orgId, obj.body.toString("utf8"));
          return Buffer.from(b64, "base64");
        });
        reply.header("cache-control", "private, no-store").header("accept-ranges", "bytes");
        reply.type("audio/wav");
        const range = parseByteRange(req.headers.range, audio.length);
        if (range.kind === "unsatisfiable") {
          return reply.code(416).header("content-range", `bytes */${audio.length}`).send();
        }
        if (range.kind === "part") {
          return reply
            .code(206)
            .header("content-range", `bytes ${range.start}-${range.end}/${audio.length}`)
            .send(audio.subarray(range.start, range.end + 1));
        }
        return reply.send(audio);
      },
    );

    // ------------------------------------------------------------------ "Call with AI"

    async function recentCall(
      tx: TenantTx,
      contactId: string,
    ): Promise<{ reason: "CALL_IN_PROGRESS" | "CALLED_RECENTLY"; retryAt: string | null } | null> {
      const live = await tx.call.findFirst({
        where: { contactId, direction: "OUTBOUND", status: { in: ["RINGING", "IN_PROGRESS"] } },
        select: { id: true },
      });
      if (live) return { reason: "CALL_IN_PROGRESS", retryAt: null };
      // VOICE_CALL_COOLDOWN_MINUTES: 0 for local testing with one phone, never below 10 in
      // production (checked at start).
      const cooldown = env.VOICE_CALL_COOLDOWN_MINUTES;
      if (cooldown === 0) return null;
      const since = new Date(Date.now() - cooldown * 60_000);
      const last = await tx.call.findFirst({
        where: {
          contactId,
          direction: "OUTBOUND",
          createdAt: { gte: since },
          NOT: { status: "FAILED", answeredAt: null },
        },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      if (!last) return null;
      const retryAt = new Date(last.createdAt.getTime() + cooldown * 60_000);
      return { reason: "CALLED_RECENTLY", retryAt: retryAt.toISOString() };
    }

    async function canCall(tx: TenantTx, contactId: string, purpose: "SERVICE" | "MARKETING") {
      found(await tx.contact.findUnique({ where: { id: contactId }, select: { id: true } }));
      const decision = await canContact(tx, contactId, "CALL", purpose, new Date());
      const numberPurpose = purposeForCall(purpose);
      // On the real phone network a test (FAKE) number is never the caller ID: the provider
      // would drop the call before it rings.
      const realPhones = ctx.voiceRooms.dialsRealPhones && !env.VOICE_SIMULATED_CALLS;
      const number = await tx.phoneNumber.findFirst({
        where: {
          purpose: numberPurpose,
          status: "ACTIVE",
          ...(realPhones ? { provider: { not: "FAKE" as const } } : {}),
        },
        orderBy: { createdAt: "asc" },
      });
      if (!decision.allowed) {
        return {
          allowed: false,
          reason: decision.reason,
          purpose,
          callingNumber: number?.e164 ?? null,
          decision,
          number,
        };
      }
      if (!number) {
        return {
          allowed: false,
          reason: "NO_CALLING_NUMBER",
          purpose,
          callingNumber: null,
          decision,
          number,
        };
      }
      if (!seriesFits(numberPurpose, number.series)) {
        return {
          allowed: false,
          reason: "NUMBER_SERIES_MISMATCH",
          purpose,
          callingNumber: number.e164,
          decision,
          number,
        };
      }
      // TCCCPR Third Amendment (2026): AI calls only from numbers declared to the provider.
      if (!number.a2pDeclaredAt) {
        return {
          allowed: false,
          reason: "A2P_NOT_DECLARED",
          purpose,
          callingNumber: number.e164,
          decision,
          number,
        };
      }
      // The AI hangs up at once when the voice advisor is off: never ring someone for that.
      const advisor = await tx.advisorSettings.findUnique({
        where: { organizationId: number.organizationId },
        select: { voiceMode: true },
      });
      if ((advisor?.voiceMode ?? "OFF") === "OFF") {
        return {
          allowed: false,
          reason: "VOICE_OFF",
          purpose,
          callingNumber: number.e164,
          decision,
          number,
        };
      }
      // The plan and balance: the worker refuses to dial without them (checkEntitlement is the
      // one gate), so say it here before anyone presses the button. A read-only check: the
      // worker records the "blocked" event if a call is ever refused.
      const billing = await checkEntitlement(tx, number.organizationId, "AI_OUTBOUND_CALL", {
        announce: false,
      });
      if (!billing.allowed) {
        return {
          allowed: false,
          reason: `BILLING_${billing.reason}`,
          purpose,
          callingNumber: number.e164,
          decision,
          number,
        };
      }
      // One AI call at a time per contact, and a pause between calls: never a dialling
      // campaign. A call that failed on our side before the person answered does not count.
      const blocked = await recentCall(tx, contactId);
      if (blocked) {
        return {
          allowed: false,
          reason: blocked.reason,
          purpose,
          callingNumber: number.e164,
          retryAt: blocked.retryAt,
          decision,
          number,
        };
      }
      return {
        allowed: true,
        reason: decision.reason,
        purpose,
        callingNumber: number.e164,
        decision,
        number,
      };
    }

    app.get(
      "/voice/contacts/:contactId/can-call",
      {
        schema: {
          tags,
          summary:
            "May the AI call this contact now? (canContact plus the calling number's series)",
          params: z.object({ contactId: z.uuid() }),
          querystring: z.object({ purpose: z.enum(["SERVICE", "MARKETING"]).default("SERVICE") }),
          response: { 200: canCallResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.call");
        return db.withMember(m, async (tx) => {
          const r = await canCall(tx, req.params.contactId, req.query.purpose);
          return {
            allowed: r.allowed,
            reason: r.reason,
            purpose: r.purpose,
            callingNumber: r.callingNumber,
            retryAt: "retryAt" in r ? r.retryAt : null,
          };
        });
      },
    );

    app.post(
      "/voice/calls",
      {
        schema: {
          tags,
          summary:
            "Call with AI: one call to a contact now (a callback or a follow-up). Checked with canContact and the number series; the worker dials.",
          body: z.object({
            contactId: z.uuid(),
            purpose: z.enum(["SERVICE", "MARKETING"]).default("SERVICE"),
          }),
          response: { 200: z.object({ callId: z.uuid() }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.call");
        if (!ctx.voiceRooms.configured) throw new AppError(ErrorCode.VOICE_NOT_CONFIGURED);
        return db.withMember(m, async (tx) => {
          const r = await canCall(tx, req.body.contactId, req.body.purpose);
          if (!r.allowed) {
            const code =
              r.reason === "NO_CALLING_NUMBER"
                ? ErrorCode.NO_CALLING_NUMBER
                : r.reason === "NUMBER_SERIES_MISMATCH"
                  ? ErrorCode.NUMBER_SERIES_MISMATCH
                  : r.reason === "A2P_NOT_DECLARED"
                    ? ErrorCode.A2P_NOT_DECLARED
                    : r.reason === "CALL_IN_PROGRESS"
                      ? ErrorCode.CALL_IN_PROGRESS
                      : r.reason === "CALLED_RECENTLY"
                        ? ErrorCode.CALLED_RECENTLY
                        : r.reason === "VOICE_OFF"
                          ? ErrorCode.VOICE_ADVISOR_OFF
                          : r.reason.startsWith("BILLING_")
                            ? ErrorCode.CALL_NOT_IN_PLAN
                            : ErrorCode.CALL_BLOCKED;
            throw new AppError(code, {
              details: { reason: r.reason, ...("retryAt" in r ? { retryAt: r.retryAt } : {}) },
            });
          }
          const enquiry = await tx.enquiry.findFirst({
            where: { contactId: req.body.contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
            orderBy: { createdAt: "desc" },
          });
          const id = crypto.randomUUID();
          await tx.call.create({
            data: {
              id,
              organizationId: m.orgId,
              direction: "OUTBOUND",
              mode: "PHONE",
              status: "RINGING",
              purpose: req.body.purpose,
              fromNumber: r.number!.e164,
              toNumber: r.decision.address,
              phoneNumberId: r.number!.id,
              contactId: req.body.contactId,
              enquiryId: enquiry?.id ?? null,
              requestedByUserId: m.userId,
              roomName: `call-${id}`,
            },
          });
          await emitEvent(tx, {
            type: "call.requested",
            organizationId: m.orgId,
            payload: { callId: id, requestedByUserId: m.userId },
            actor: actorOf(m.auth),
          });
          return { callId: id };
        });
      },
    );

    // ------------------------------------------------------------------ Talk to the advisor

    const testCallOut = z.object({
      callId: z.uuid(),
      mode: z.enum(["BROWSER_AUDIO", "BROWSER_TEXT"]),
      liveKitUrl: z.string().nullable(),
      token: z.string().nullable(),
      opening: z.string().nullable(),
      locale: z.string(),
      usingFakeSpeech: z.boolean(),
    });

    app.post(
      "/voice/test-calls",
      {
        schema: {
          tags,
          summary:
            "Talk to the advisor: a test call from the browser (microphone, or text with fake speech). Nothing is sent to customers or saved to the CRM.",
          body: z.object({
            mode: z.enum(["BROWSER_AUDIO", "BROWSER_TEXT"]).default("BROWSER_TEXT"),
            /** Talk as this contact (tools read their data; nothing is saved or sent). */
            contactId: z.uuid().nullable().default(null),
          }),
          response: { 200: testCallOut },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.test");
        const mode = req.body.mode;
        if (mode === "BROWSER_AUDIO" && !ctx.voiceRooms.configured) {
          throw new AppError(ErrorCode.VOICE_NOT_CONFIGURED);
        }
        const id = crypto.randomUUID();
        const room = `call-${id}`;
        const locale = await db.withMember(m, async (tx) => {
          // The tester must be able to see the contact (record visibility applies).
          const contact = req.body.contactId
            ? found(await tx.contact.findUnique({ where: { id: req.body.contactId } }))
            : null;
          await tx.call.create({
            data: {
              id,
              organizationId: m.orgId,
              direction: "BROWSER",
              mode,
              status: "RINGING",
              testMode: true,
              requestedByUserId: m.userId,
              roomName: room,
              contactId: contact?.id ?? null,
            },
          });
          return m.auth.user.locale ?? m.organization.defaultLocale;
        });
        if (mode === "BROWSER_AUDIO") {
          const settings = await db.withMember(m, (tx) => getVoiceSettings(tx, m.orgId));
          await ctx.voiceRooms.startRoom({ room, callId: id, maxMinutes: settings.maxCallMinutes });
          const token = await ctx.voiceRooms.browserToken({
            room,
            identity: `tester-${m.userId}`,
            name: m.auth.user.name,
          });
          return {
            callId: id,
            mode,
            liveKitUrl: ctx.voiceRooms.url,
            token,
            opening: null,
            locale,
            usingFakeSpeech: usingFakeSpeech(),
          };
        }
        const started = await agent().begin(id);
        return {
          callId: id,
          mode,
          liveKitUrl: null,
          token: null,
          opening: started.opening,
          locale: started.locale,
          usingFakeSpeech: true,
        };
      },
    );

    /** The tester's own test call (other people's test calls are not theirs to drive). */
    async function ownTestCall(m: ReturnType<typeof requireMember>, id: string) {
      return db.withMember(m, async (tx) => {
        const c = found(await tx.call.findUnique({ where: { id } }));
        if (!c.testMode || c.requestedByUserId !== m.userId)
          throw new AppError(ErrorCode.NOT_FOUND);
        return c;
      });
    }

    app.post(
      "/voice/test-calls/:id/say",
      {
        schema: {
          tags,
          summary:
            "Text mode: say one line to the advisor; returns what it said, tools, checks and speed",
          params: z.object({ id: z.uuid() }),
          body: z.object({ text: z.string().trim().min(1).max(1000) }),
          response: {
            200: z.object({
              lines: z.array(
                z.object({
                  speaker: z.enum(["AGENT", "SYSTEM"]),
                  text: z.string(),
                  kind: z.enum(["SPEECH", "FILLER", "PHRASE"]),
                }),
              ),
              tools: z.array(z.object({ name: z.string(), ok: z.boolean(), ms: z.number() })),
              grounding: z.string(),
              checkMs: z.array(z.number()),
              ended: z.boolean(),
              handover: z.string().nullable(),
              totalMs: z.number(),
              costMinor: z.string(),
            }),
          },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.test");
        const c = await ownTestCall(m, req.params.id);
        if (c.endedAt || c.mode !== "BROWSER_TEXT" || !agent().has(c.id)) {
          throw new AppError(ErrorCode.CONFLICT);
        }
        const out = await agent().turn(c.id, req.body.text);
        const after = await db.withMember(m, (tx) =>
          tx.call.findUniqueOrThrow({ where: { id: c.id } }),
        );
        return { ...out, costMinor: callTotalMinor(after).toString() };
      },
    );

    app.post(
      "/voice/test-calls/:id/end",
      {
        schema: {
          tags,
          summary: "End a test call",
          params: z.object({ id: z.uuid() }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.test");
        const c = await ownTestCall(m, req.params.id);
        if (!c.endedAt) {
          if (agent().has(c.id)) await agent().end(c.id);
          else {
            await db.withMember(m, async (tx) => {
              const { endCall } = await import("@eigen/db");
              await endCall(tx, c.id, "COMPLETED", { actor: actorOf(m.auth) });
            });
            await ctx.voiceRooms.closeRoom(c.roomName).catch(() => undefined);
          }
        }
        return { ok: true as const };
      },
    );

    // ------------------------------------------------------------------ Voice health

    app.get(
      "/voice/health",
      {
        schema: {
          tags,
          summary: "Voice speed (percentiles per step) and failures",
          querystring: z.object({
            days: z.coerce.number().int().min(1).max(90).default(7),
            includeTests: z.enum(["true", "false"]).default("true"),
          }),
          response: { 200: voiceHealthSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        const since = new Date(Date.now() - req.query.days * 86_400_000);
        const testFilter = req.query.includeTests === "true" ? {} : { testMode: false };
        return db.withMember(m, async (tx) => {
          const calls = await tx.call.findMany({
            where: { createdAt: { gte: since }, ...testFilter },
            select: {
              id: true,
              failureReason: true,
              status: true,
              providerConfig: true,
              durationSeconds: true,
              sttMinor: true,
              ttsMinor: true,
              modelMinor: true,
              telephonyMinor: true,
            },
          });
          const ids = calls.map((c) => c.id);
          const providerByCall = new Map(calls.map((c) => [c.id, c.providerConfig ?? "default"]));
          const turns = await tx.callTurn.findMany({
            where: { callId: { in: ids }, speaker: "AGENT" },
            select: {
              callId: true,
              locale: true,
              endOfSpeechMs: true,
              turnDecisionMs: true,
              sttFinalMs: true,
              llmFirstTokenMs: true,
              groundingMs: true,
              ttsFirstAudioMs: true,
              networkMs: true,
              totalMs: true,
              grounding: true,
            },
          });
          const stageKeys = [
            "endOfSpeechMs",
            "turnDecisionMs",
            "sttFinalMs",
            "llmFirstTokenMs",
            "groundingMs",
            "ttsFirstAudioMs",
            "networkMs",
            "totalMs",
          ] as const;
          const summarizeStages = (rows: typeof turns) => {
            const out: Record<
              string,
              { p50: number | null; p90: number | null; p95: number | null; n: number }
            > = {};
            for (const k of stageKeys) {
              const values = rows.map((t) => t[k]).filter((v): v is number => v !== null);
              out[k] = {
                p50: percentile(values, 50),
                p90: percentile(values, 90),
                p95: percentile(values, 95),
                n: values.length,
              };
            }
            return out;
          };
          const percentiles = summarizeStages(turns);
          const byLocaleGroups = new Map<string, typeof turns>();
          const byProviderGroups = new Map<string, typeof turns>();
          for (const t of turns) {
            const loc = t.locale ?? "unknown";
            const locList = byLocaleGroups.get(loc) ?? [];
            locList.push(t);
            byLocaleGroups.set(loc, locList);

            const prov = providerByCall.get(t.callId) ?? "default";
            const provList = byProviderGroups.get(prov) ?? [];
            provList.push(t);
            byProviderGroups.set(prov, provList);
          }
          const byLocale: Record<string, ReturnType<typeof summarizeStages>> = {};
          for (const [loc, rows] of byLocaleGroups) byLocale[loc] = summarizeStages(rows);
          const byProvider: Record<string, ReturnType<typeof summarizeStages>> = {};
          for (const [prov, rows] of byProviderGroups) byProvider[prov] = summarizeStages(rows);
          const failures: Record<string, number> = {};
          for (const c of calls) {
            if (c.failureReason) failures[c.failureReason] = (failures[c.failureReason] ?? 0) + 1;
            else if (c.status === "FAILED") failures.CALL_FAILED = (failures.CALL_FAILED ?? 0) + 1;
          }
          const groundingFailed = turns.filter((t) => t.grounding === "FAILED").length;
          if (groundingFailed) failures.GROUNDING_FAILED = groundingFailed;
          const alerts: Array<{
            kind: string;
            severity: "LOW" | "MEDIUM" | "HIGH";
            message: string;
          }> = [];
          const totalP50 = percentiles.totalMs?.p50 ?? 0;
          const totalP95 = percentiles.totalMs?.p95 ?? 0;
          if (
            percentiles.totalMs?.n &&
            (totalP50 > VOICE_LATENCY_TARGETS.p50Ms || totalP95 > VOICE_LATENCY_TARGETS.p95Ms)
          ) {
            alerts.push({
              kind: "LATENCY_ABOVE_TARGET",
              severity: "HIGH",
              message: `p50 ${Math.round(totalP50)} ms / p95 ${Math.round(totalP95)} ms exceeds target (${VOICE_LATENCY_TARGETS.p50Ms}/${VOICE_LATENCY_TARGETS.p95Ms} ms)`,
            });
          }
          const earlyHangups = calls.filter(
            (c) => (c.durationSeconds ?? 999) > 0 && (c.durationSeconds ?? 999) <= 15,
          ).length;
          if (calls.length >= 4 && earlyHangups / calls.length > 0.25) {
            alerts.push({
              kind: "EARLY_HANGUP_SPIKE",
              severity: "MEDIUM",
              message: `${earlyHangups}/${calls.length} calls ended within 15 seconds`,
            });
          }
          if (Object.keys(failures).length > 0) {
            alerts.push({
              kind: "PROVIDER_ERRORS",
              severity: "HIGH",
              message: `${Object.values(failures).reduce((a, b) => a + b, 0)} call/grounding failures in period`,
            });
          }

          const costBuckets = new Map<
            string,
            { sec: number; stt: number; tts: number; model: number; tel: number }
          >();
          for (const c of calls) {
            const prof = c.providerConfig ?? "default";
            const cur = costBuckets.get(prof) ?? { sec: 0, stt: 0, tts: 0, model: 0, tel: 0 };
            cur.sec += c.durationSeconds ?? 0;
            cur.stt += Number(c.sttMinor);
            cur.tts += Number(c.ttsMinor);
            cur.model += Number(c.modelMinor);
            cur.tel += Number(c.telephonyMinor);
            costBuckets.set(prof, cur);
          }
          const costPerMinute = [...costBuckets.entries()].map(([profile, b]) => {
            const mins = Math.max(0.1, b.sec / 60);
            const sttPaisePerMin = Number((b.stt / mins).toFixed(1));
            const ttsPaisePerMin = Number((b.tts / mins).toFixed(1));
            const modelPaisePerMin = Number((b.model / mins).toFixed(1));
            const telephonyPaisePerMin = Number((b.tel / mins).toFixed(1));
            return {
              profile,
              minutes: Number((b.sec / 60).toFixed(2)),
              sttPaisePerMin,
              ttsPaisePerMin,
              modelPaisePerMin,
              telephonyPaisePerMin,
              totalPaisePerMin: Number(
                (sttPaisePerMin + ttsPaisePerMin + modelPaisePerMin + telephonyPaisePerMin).toFixed(
                  1,
                ),
              ),
            };
          });

          return {
            days: req.query.days,
            calls: calls.length,
            turns: turns.length,
            percentiles,
            byLocale,
            byProvider,
            alerts,
            costPerMinute,
            failures,
            targets: { p50Ms: VOICE_LATENCY_TARGETS.p50Ms, p95Ms: VOICE_LATENCY_TARGETS.p95Ms },
          };
        });
      },
    );

    // ------------------------------------------------------------------ Call quality (ADR 0088)

    app.get(
      "/voice/quality",
      {
        schema: {
          tags,
          summary:
            "Problems found on calls (automatic flags and the call judge) per problem, language and prompt version, and the worst calls",
          querystring: z.object({
            days: z.coerce.number().int().min(1).max(90).default(1),
            includeTests: z.enum(["true", "false"]).default("true"),
          }),
          response: { 200: voiceQualitySchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        const since = new Date(Date.now() - req.query.days * 86_400_000);
        return db.withMember(m, async (tx) => {
          const calls = await tx.call.findMany({
            where: {
              endedAt: { gte: since },
              turns: { some: { speaker: "CALLER" } },
              ...(req.query.includeTests === "true" ? {} : { testMode: false }),
            },
            select: {
              id: true,
              startedAt: true,
              languages: true,
              promptVersion: true,
              durationSeconds: true,
              testMode: true,
              reviewTags: {
                select: { tag: true, turnSeq: true, notes: true, reviewerUserId: true },
              },
              turns: {
                where: { speaker: "CALLER", hearingWords: { not: null } },
                select: { hearingWords: true, hearingEdits: true },
              },
            },
            take: 5000,
          });
          return summarizeQuality(
            req.query.days,
            calls.map(({ reviewTags, turns, ...c }) => ({
              ...c,
              tags: reviewTags,
              hearing: turns.map((t) => ({
                words: t.hearingWords ?? 0,
                edits: t.hearingEdits ?? 0,
              })),
            })),
          );
        });
      },
    );

    const REVIEW_TAGS = [
      "TOO_SLOW",
      "CUT_ME_OFF",
      "WRONG_WORD",
      "ROBOTIC",
      "WRONG_LANGUAGE",
      "MISPRONOUNCED",
    ] as const;

    app.get(
      "/voice/calls/:id/tags",
      {
        schema: {
          tags,
          summary: "List human review tags on a call",
          params: z.object({ id: z.uuid() }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.callReviewTag.findMany({
            where: { callId: req.params.id },
            orderBy: { createdAt: "desc" },
          });
          return { tags: rows };
        });
      },
    );

    app.post(
      "/voice/calls/:id/tags",
      {
        schema: {
          tags,
          summary: "Tag a problem on a call for voice tuning review",
          params: z.object({ id: z.uuid() }),
          body: z.object({
            tag: z.enum(REVIEW_TAGS),
            turnSeq: z.number().int().min(1).optional(),
            notes: z.string().max(400).optional(),
          }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const call = await tx.call.findUnique({
            where: { id: req.params.id },
            select: { id: true, organizationId: true, voiceProfileId: true },
          });
          if (!call) throw new AppError(ErrorCode.NOT_FOUND);
          const row = await tx.callReviewTag.create({
            data: {
              organizationId: call.organizationId,
              callId: call.id,
              turnSeq: req.body.turnSeq ?? null,
              tag: req.body.tag,
              notes: req.body.notes ?? null,
              reviewerUserId: m.userId,
              voiceProfileId: call.voiceProfileId ?? null,
            },
          });
          return { id: row.id, tag: row.tag };
        });
      },
    );

    // ------------------------------------------------------------------ Replay tests (ADR 0089)

    const replayView = (r: {
      id: string;
      callId: string;
      turnSeq: number;
      tag: string;
      expectation: string | null;
      lastVersion: string | null;
      lastPassed: boolean | null;
      lastWhy: string | null;
      lastRunAt: Date | null;
      createdAt: Date;
      call: { startedAt: Date };
    }) => ({
      id: r.id,
      callId: r.callId,
      callStartedAt: r.call.startedAt.toISOString(),
      turnSeq: r.turnSeq,
      tag: r.tag,
      expectation: r.expectation,
      lastVersion: r.lastVersion,
      lastPassed: r.lastPassed,
      lastWhy: r.lastWhy,
      lastRunAt: r.lastRunAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    });

    app.post(
      "/voice/calls/:id/replays",
      {
        schema: {
          tags,
          summary:
            "Save a bad moment of a call as a replay test: new advisor versions must not repeat it",
          params: z.object({ id: z.uuid() }),
          body: z.object({
            turnSeq: z.number().int().min(1),
            tag: z.string().max(40),
            expectation: z.string().trim().max(300).optional(),
          }),
          response: { 200: replayCaseSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        // Only what the model said can be replayed, not speech or timing.
        if (!isReplayableTag(req.body.tag)) throw new AppError(ErrorCode.VALIDATION_FAILED);
        return db.withMember(m, async (tx) => {
          const call = await tx.call.findUnique({
            where: { id: req.params.id },
            select: { id: true, organizationId: true, endedAt: true },
          });
          if (!call) throw new AppError(ErrorCode.NOT_FOUND);
          const line = await tx.callTurn.findFirst({
            where: { callId: call.id, seq: req.body.turnSeq, speaker: { in: ["AGENT", "CALLER"] } },
          });
          if (!call.endedAt || !line) throw new AppError(ErrorCode.VALIDATION_FAILED);
          const row = await tx.voiceReplayCase.upsert({
            where: {
              callId_turnSeq_tag: { callId: call.id, turnSeq: req.body.turnSeq, tag: req.body.tag },
            },
            update: { expectation: req.body.expectation || null },
            create: {
              organizationId: call.organizationId,
              callId: call.id,
              turnSeq: req.body.turnSeq,
              tag: req.body.tag,
              expectation: req.body.expectation || null,
              createdByUserId: m.userId,
            },
            include: { call: { select: { startedAt: true } } },
          });
          return replayView(row);
        });
      },
    );

    app.get(
      "/voice/replays",
      {
        schema: {
          tags,
          summary: "Replay tests and how each did on the last advisor version replayed",
          querystring: z.object({ callId: z.uuid().optional() }),
          response: { 200: z.object({ items: z.array(replayCaseSchema) }) },
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.voiceReplayCase.findMany({
            where: req.query.callId ? { callId: req.query.callId } : {},
            include: { call: { select: { startedAt: true } } },
            orderBy: { createdAt: "desc" },
            take: 500,
          });
          return { items: rows.map(replayView) };
        });
      },
    );

    app.delete(
      "/voice/replays/:replayId",
      {
        schema: {
          tags,
          summary: "Remove a replay test (the call and its tags stay)",
          params: z.object({ replayId: z.uuid() }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const gone = await tx.voiceReplayCase.deleteMany({ where: { id: req.params.replayId } });
          if (!gone.count) throw new AppError(ErrorCode.NOT_FOUND);
          return { ok: true as const };
        });
      },
    );

    app.get(
      "/voice/review-summary",
      {
        schema: {
          tags,
          summary: "Human review tag counts per voice profile",
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.callReviewTag.findMany({
            select: { tag: true, voiceProfileId: true },
          });
          const counts: Record<string, Record<string, number>> = {};
          for (const r of rows) {
            const prof = r.voiceProfileId ?? "default";
            counts[prof] ??= {};
            counts[prof]![r.tag] = (counts[prof]![r.tag] ?? 0) + 1;
          }
          return { counts };
        });
      },
    );

    // ------------------------------------------------------------------ Profiles & A/B rollout

    app.get(
      "/voice/profiles",
      { schema: { tags, summary: "List versioned voice profiles" } },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, async (tx) => {
          const profiles = await tx.voiceProfile.findMany({
            orderBy: [{ createdAt: "desc" }],
          });
          return { profiles };
        });
      },
    );

    app.post(
      "/voice/profiles",
      {
        schema: {
          tags,
          summary: "Create a new versioned voice profile",
          body: z.object({
            name: z.string().trim().min(1).max(60),
            voiceByLocale: z.record(z.string(), z.string()).default({}),
            pace: z.number().min(0.75).max(1.3).default(1.0),
            pitch: z.number().min(-0.5).max(0.5).default(0.0),
            modelConfig: z.record(z.string(), z.unknown()).default({}),
            endpointingConfig: z.record(z.string(), z.unknown()).default({}),
            interruptionConfig: z.record(z.string(), z.unknown()).default({}),
            promptVersion: z.string().default("v3"),
          }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const latest = await tx.voiceProfile.findFirst({
            where: { name: req.body.name },
            orderBy: { version: "desc" },
            select: { version: true },
          });
          const profile = await tx.voiceProfile.create({
            data: {
              organizationId: m.orgId,
              name: req.body.name,
              version: (latest?.version ?? 0) + 1,
              voiceByLocale: req.body.voiceByLocale,
              pace: req.body.pace,
              pitch: req.body.pitch,
              modelConfig: req.body.modelConfig as Prisma.InputJsonValue,
              endpointingConfig: req.body.endpointingConfig as Prisma.InputJsonValue,
              interruptionConfig: req.body.interruptionConfig as Prisma.InputJsonValue,
              promptVersion: req.body.promptVersion,
              createdByUserId: m.userId,
            },
          });
          return { profile };
        });
      },
    );

    app.post(
      "/voice/profiles/:id/activate",
      {
        schema: {
          tags,
          summary: "Activate or roll back to a voice profile",
          params: z.object({ id: z.uuid() }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const target = await tx.voiceProfile.findUnique({ where: { id: req.params.id } });
          if (!target) throw new AppError(ErrorCode.NOT_FOUND);
          await tx.voiceProfile.updateMany({ data: { isActive: false } });
          await tx.voiceProfile.update({ where: { id: target.id }, data: { isActive: true } });
          await tx.voiceSettings.updateMany({
            data: {
              voices: target.voiceByLocale as Prisma.InputJsonValue,
              speechSpeed: target.pace,
            },
          });
          return { ok: true as const, activeProfileId: target.id };
        });
      },
    );

    app.get(
      "/voice/ab-tests",
      { schema: { tags, summary: "List voice A/B tests with outcome comparisons" } },
      async (req) => {
        const m = requireMember(req, "voice.calls.view");
        return db.withMember(m, async (tx) => {
          const tests = await tx.voiceAbTest.findMany({ orderBy: { createdAt: "desc" } });
          return { tests };
        });
      },
    );

    app.post(
      "/voice/ab-tests",
      {
        schema: {
          tags,
          summary: "Start an A/B test between two voice profiles",
          body: z.object({
            name: z.string().trim().min(1).max(80),
            profileAId: z.uuid(),
            profileBId: z.uuid(),
            splitPctA: z.number().int().min(10).max(90).default(50),
          }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const test = await tx.voiceAbTest.create({
            data: {
              organizationId: m.orgId,
              name: req.body.name,
              profileAId: req.body.profileAId,
              profileBId: req.body.profileBId,
              splitPctA: req.body.splitPctA,
            },
          });
          return { test };
        });
      },
    );

    app.post(
      "/voice/ab-tests/:id/promote",
      {
        schema: {
          tags,
          summary: "Promote winning profile of an A/B test",
          params: z.object({ id: z.uuid() }),
          body: z.object({ winnerProfileId: z.uuid() }),
        },
      },
      async (req) => {
        const m = requireMember(req, "voice.manage");
        return db.withMember(m, async (tx) => {
          const winner = await tx.voiceProfile.findUnique({
            where: { id: req.body.winnerProfileId },
          });
          if (!winner) throw new AppError(ErrorCode.NOT_FOUND);
          await tx.voiceProfile.updateMany({ data: { isActive: false } });
          await tx.voiceProfile.update({ where: { id: winner.id }, data: { isActive: true } });
          await tx.voiceAbTest.update({
            where: { id: req.params.id },
            data: { status: "COMPLETED", winnerProfileId: winner.id, endedAt: new Date() },
          });
          return { ok: true as const, winnerProfileId: winner.id };
        });
      },
    );
  };
