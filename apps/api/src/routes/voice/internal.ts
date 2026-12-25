import {
  cutOffNote,
  recordingTruthNote,
  advancePlaybookStage,
  buildCallBriefing,
  buildVoiceSystem,
  spokenCompanyName,
  checkSpokenSentence,
  detectCallScreener,
  detectDontCall,
  detectObjection,
  detectScreenerUnavailable,
  detectMachineAnytime,
  detectVoicemail,
  detectRecordingObjection,
  emptyEffects,
  estimateCostPaise,
  executeTool,
  fill,
  inspectMessage,
  loadObjections,
  loadVoicePrompts,
  maskForModel,
  type MaskVault,
  monthSpend,
  newVault,
  redactAgentLine,
  redactForTranscript,
  safeSetting,
  scoreCallQuality,
  VOICE_EVENT_TEXT,
  AUTO_FLAGS,
  detectCallFlags,
  signToken,
  verifyToken,
  voicePhrase,
  leadOpening,
  leadTestOpening,
  openingArm,
  closingOf,
  askedLanguage,
  askedWhichProject,
  answerToLanguageOffer,
  chooseCallLocale,
  languageToOffer,
  looksMisheard,
  guardFacts,
  madeUpAnswer,
  type PendingBudget,
  repeatedQuestion,
  saveCallFacts,
  settleBudget,
  trackCall,
  trackerNotes,
  declinesCallback,
  mentionsCallTime,
  leadWhoLine,
  forSpeaker,
  classifyWhoReply,
  realFirstName,
  voiceToolSpecs,
  pickTransferTarget,
  whisperSummary,
  withinHours,
  istNowLabel,
  loadSettings,
  type ChatMessage,
  type PlaybookStage,
} from "@eigen/agent";
import {
  appendCallTurn,
  contactForCaller,
  emitEvent,
  endCall,
  getVoiceSettings,
  notifyUser,
  outboundCallBrief,
  pickAssignee,
  Prisma,
  recordConsent,
  type TenantTx,
} from "@eigen/db";
import {
  addSpeakable,
  AppError,
  callVoices,
  resolveVoice,
  speakingName,
  voiceGender,
  ErrorCode,
  formatIndianWords,
  isSupportedLocale,
  money,
  normalizePhone,
  okSchema,
  transferTargetSchema,
  type Locale,
  type WorkingHours,
} from "@eigen/shared";
import type { Call } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppContext } from "../../lib/context.ts";
import { tokensMatch } from "../advisor/internal.ts";

const tags = ["internal"];
/** The per-call token stops working after this (a call lasts at most 60 minutes). */
const CALL_TOKEN_TTL_MS = 2 * 60 * 60_000;
const ACTOR = { type: "AI_ADVISOR" as const, label: "AI advisor (voice)" };
const SYSTEM_ACTOR = { type: "SYSTEM" as const, label: "voice gateway" };

const metricsSchema = z.object({
  endOfSpeechMs: z.number().int().min(0).max(600_000).nullable().default(null),
  turnDecisionMs: z.number().int().min(0).max(600_000).nullable().default(null),
  sttFinalMs: z.number().int().min(0).max(600_000).nullable().default(null),
  llmFirstTokenMs: z.number().int().min(0).max(600_000).nullable().default(null),
  groundingMs: z.number().int().min(0).max(600_000).nullable().default(null),
  ttsFirstAudioMs: z.number().int().min(0).max(600_000).nullable().default(null),
  networkMs: z.number().int().min(0).max(600_000).nullable().default(null),
  callerSideMs: z.number().int().min(0).max(600_000).nullable().default(null),
  totalMs: z.number().int().min(0).max(600_000).nullable().default(null),
});

const startSchema = z.object({
  callId: z.uuid(),
  callToken: z.string(),
  enabled: z.boolean(),
  testMode: z.boolean(),
  mode: z.enum(["PHONE", "BROWSER_AUDIO", "BROWSER_TEXT"]),
  direction: z.enum(["INBOUND", "OUTBOUND", "BROWSER"]),
  locale: z.string(),
  promptVersion: z.string(),
  system: z.string(),
  /** Sent to the model after a sentence failed the grounding check ({{misses}}). */
  correction: z.string(),
  opening: z.string(),
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      inputSchema: z.record(z.string(), z.unknown()),
    }),
  ),
  model: z.object({
    provider: z.enum(["anthropic", "gemini", "fake"]),
    name: z.string(),
    maxTokens: z.number().int(),
  }),
  speech: z.object({
    provider: z.enum(["sarvam", "fake"]),
    voices: z.record(z.string(), z.string()),
    speed: z.number().optional(),
    warmth: z.string().optional(),
    vadSensitivity: z.string().optional(),
    noiseProfile: z.string().optional(),
  }),
  playbookGoal: z.string().optional(),
  playbookStage: z.string().optional(),
  briefing: z.record(z.string(), z.unknown()).optional(),
  phrases: z.record(z.string(), z.record(z.string(), z.string())),
  /** Spoken lines with no customer details, whose audio may be kept and replayed. */
  cacheable: z.array(z.string()),
  fillers: z.record(z.string(), z.array(z.string())),
  pronunciations: z.array(z.object({ term: z.string(), say: z.string() })),
  limits: z.object({
    maxCallMinutes: z.number().int(),
    silencePromptSeconds: z.number().int(),
    silenceMaxPrompts: z.number().int(),
  }),
  recording: z.boolean(),
  callerVerified: z.boolean(),
  /** v26+: the agent speaks the gateway's named transfer lines and lets the model answer after
   * a failed transfer, never a fixed callback step (ADR 0098). */
  honestHandover: z.boolean().default(false),
});
type StartPayload = z.infer<typeof startSchema>;

function sealVault(vault: MaskVault): string {
  return JSON.stringify({ values: [...vault.values.entries()], counters: vault.counters });
}
function openVault(json: string | null): MaskVault {
  if (!json) return newVault();
  const data = JSON.parse(json) as { values: [string, string][]; counters: Record<string, number> };
  return { values: new Map(data.values), counters: data.counters };
}

const companyHours = (s: {
  workingDays: number[];
  workStartMinute: number;
  workEndMinute: number;
}) =>
  ({
    days: s.workingDays,
    startMinute: s.workStartMinute,
    endMinute: s.workEndMinute,
  }) as WorkingHours;

/**
 * The voice gateway for the Python voice agent (Prompt 6). Two locks on every call: the
 * service token (which service) and a per-call token (which company and which call). The
 * agent never sees a database, a provider key of the company or the masked values.
 */
export const voiceInternalRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, env } = ctx;
    const secret = env.ADVISOR_SECRET;
    // The recording arrives as raw WAV bytes.
    app.addContentTypeParser(
      ["audio/wav", "audio/x-wav", "application/octet-stream"],
      { parseAs: "buffer", bodyLimit: 64 * 1024 * 1024 },
      (_req, body, done) => done(null, body),
    );
    const sys = (orgId: string) => ({ actor: "system" as const, orgId });
    const voicePrompts = () => loadVoicePrompts(ctx.advisor.promptVersion);

    const service = (req: FastifyRequest) => {
      if (!tokensMatch(env.ADVISOR_SERVICE_TOKEN, req.headers["x-advisor-service-token"])) {
        throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
      }
    };
    /** Service token + call token for THIS call id. */
    const callAuth = (req: FastifyRequest, callId: string) => {
      service(req);
      const token = req.headers["x-call-token"];
      const data =
        typeof token === "string"
          ? verifyToken<{ o: string; c: string }>(secret, "call", token)
          : null;
      if (!data || data.c !== callId) throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
      return { orgId: data.o, callId: data.c };
    };
    const liveCall = async (tx: TenantTx, callId: string) => {
      const c = await tx.call.findUnique({ where: { id: callId } });
      if (!c) throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
      return c;
    };
    const vaultOf = async (tx: TenantTx, c: Call) =>
      openVault(
        c.sealedVault ? await ctx.encryption.decrypt(tx, c.organizationId, c.sealedVault) : null,
      );

    /** Calls about an existing booking: these get the buyer-service tools. */
    const SERVICE_PLAYBOOKS = new Set<string>([
      "buyer_service",
      "payment_reminder",
      "confirm_site_visit",
      "visit_feedback",
    ]);

    const speechProvider = (): "sarvam" | "fake" =>
      env.VOICE_SPEECH_PROVIDER === "sarvam" ||
      (env.VOICE_SPEECH_PROVIDER === "auto" && Boolean(env.SARVAM_API_KEY))
        ? "sarvam"
        : "fake";

    async function startPayload(tx: TenantTx, call: Call): Promise<StartPayload> {
      const orgId = call.organizationId;
      const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
      const advisor = await loadSettings(tx, orgId);
      const voice = await getVoiceSettings(tx, orgId);
      const contact = call.contactId
        ? await tx.contact.findUnique({ where: { id: call.contactId } })
        : null;
      const number = call.phoneNumberId
        ? await tx.phoneNumber.findUnique({ where: { id: call.phoneNumberId } })
        : null;
      const locale = openingLocale(contact);
      const prompts = voicePrompts();
      // The voice decides who is speaking: a male voice speaks as a man (name and Hindi forms).
      const speakerVoice = resolveVoice(
        locale,
        ((voice.voices ?? {}) as Record<string, string>)[locale],
      );
      const gender = voiceGender(speakerVoice);
      const asSpeaker = (text: string, l: string) => forSpeaker(text, l, gender);
      const names = {
        name: speakingName(safeSetting(advisor.advisorName, 40), speakerVoice),
        company: spokenCompanyName(org.name),
      };
      const recording = voice.recordingEnabled && call.mode !== "BROWSER_TEXT";
      // The opening always says the company and, when recording and the company keeps the
      // notice on (ADR 0083), that the call may be recorded; it does not announce the AI (owner
      // decision, ADR 0079): the advisor says it is an AI whenever asked. A company's own line
      // is used only if it says the same.
      const notice = recording && voice.recordingNotice;
      const custom =
        ((number?.greeting ?? {}) as Record<string, string>)[locale] ||
        ((voice.openingLine ?? {}) as Record<string, string>)[locale] ||
        "";
      const builtIn = asSpeaker(
        voicePhrase(prompts, notice ? "opening" : "openingNoRecording", locale, names),
        locale,
      );
      const customOk =
        custom &&
        custom.toLowerCase().includes(org.name.toLowerCase()) &&
        (!notice || /record|रिकॉर्ड|रेकॉर्ड/i.test(custom));
      const baseOpening = customOk ? safeSetting(custom, 300) : builtIn;
      const outBrief = await outboundCallBrief(tx, call.id);
      // "Talk to the advisor" as a chosen contact plays the outgoing lead call to that contact,
      // so the lead-call opening and flow can be heard at any hour without phoning anyone.
      const leadPreview = call.direction === "BROWSER" && call.testMode && Boolean(call.contactId);
      const briefing = await buildCallBriefing(tx, {
        organizationId: orgId,
        contactId: call.contactId,
        direction: leadPreview ? "OUTBOUND" : call.direction,
        campaignGoal: outBrief?.goal ?? null,
        locale,
      });
      let opening = baseOpening;
      const lead = briefing.knownRequirements[0];
      // Two openings half and half, only for companies in VOICE_OPENING_TEST_ORGS (ADR 0097).
      // Test calls always hear today's opening and are never counted.
      const arm =
        call.direction === "OUTBOUND" &&
        !call.testMode &&
        call.contactId &&
        env.VOICE_OPENING_TEST_ORGS.includes(orgId)
          ? openingArm(call.contactId)
          : null;
      const isLeadCall =
        !customOk &&
        (call.direction === "OUTBOUND" || leadPreview) &&
        (briefing.playbookGoal === "callback" || briefing.playbookGoal === "reengage_enquiry");
      const leadFactsFor = (l: string) =>
        isLeadCall && briefing.contact
          ? {
              firstName: realFirstName(briefing.contact.name),
              // Never the project's name up front (owner, 11 Dec: "don't tell them the
              // property name in advance, only if they ask"); the briefing still has it, so
              // the advisor names it when asked which property (prompt v17).
              project: null,
              lookingFor: lead ? spokenLookingFor(lead, l) : null,
              // Never where the enquiry came from (owner, 9 Dec: the opening said "you'd
              // enquired on AI advisor"); the caller may ask, and the briefing has it.
              source: null,
              formOfAddress: briefing.contact.formOfAddress,
              // Only a company in one city says it ("a property in Bengaluru"); with more,
              // the city of this enquiry is not known.
              city:
                advisor.serviceCities.length === 1
                  ? safeSetting(advisor.serviceCities[0]!, 40)
                  : null,
            }
          : null;
      const testLineFor = (l: string) => {
        const facts = arm ? leadFactsFor(l) : null;
        return facts ? leadTestOpening(prompts, l, names, facts, notice) : null;
      };
      const leadLineFor = (confirmed: boolean, l: string = locale) => {
        const facts = leadFactsFor(l);
        if (!facts) return null;
        const testLine = confirmed && arm === "B" ? testLineFor(l) : null;
        return testLine ?? leadOpening(prompts, l, names, facts, notice, confirmed);
      };
      const leadLine = leadLineFor(false);
      // A known name: first only "Hello, am I speaking with Manan?", the way a person rings;
      // the lead line follows once they answer (the caller endpoint, "leadFollowUp").
      const whoLine = leadLine
        ? leadWhoLine(
            prompts,
            locale,
            realFirstName(briefing.contact?.name ?? null),
            briefing.contact?.formOfAddress,
          )
        : null;
      // Once they say yes, the line skips a second hello by name (prompt v18).
      const followLine = whoLine ? leadLineFor(true) : null;
      const leadFollowUp = whoLine && followLine ? asSpeaker(followLine, locale) : null;
      // The same line in Hindi too: a caller who answers "haan ji boliye" hears it in Hindi
      // (owner, 16 Dec: 25 Hindi greetings got the English line). Each in that language's voice.
      const leadFollowUps: Record<string, string> = {};
      if (leadFollowUp) {
        leadFollowUps[locale] = leadFollowUp;
        for (const l of ["en", "hi"]) {
          const line = l === locale ? null : leadLineFor(true, l);
          if (!line) continue;
          const g = voiceGender(
            resolveVoice(l, ((voice.voices ?? {}) as Record<string, string>)[l]),
          );
          leadFollowUps[l] = forSpeaker(line, l, g);
        }
      }
      if (leadLine) opening = whoLine ?? asSpeaker(leadLine, locale);
      // Kept on the call, so the results compare like with like: only calls that could have
      // heard either opening are in the test.
      const openingTest = leadFollowUp && testLineFor(locale) ? arm : null;
      // Lines with no customer details (no first name, no requirement): the voice agent may keep
      // their audio and replay it on later calls (cost and speed, owner 13 Dec). Lines built
      // from the customer's facts are never listed, so their voice is never stored.
      const leadFacts = {
        firstName: realFirstName(briefing.contact?.name ?? null),
        lookingFor: lead ? spokenLookingFor(lead, locale) : null,
      };
      const cacheable: string[] = [];
      if (leadFollowUp && !leadFacts.lookingFor) cacheable.push(...Object.values(leadFollowUps));
      if (leadLine && !whoLine && !leadFacts.firstName && !leadFacts.lookingFor) {
        cacheable.push(opening);
      }
      const returning = briefing.contact?.isReturning ? briefing.knownRequirements[0] : undefined;
      const lookingFor = returning ? spokenLookingFor(returning, locale) : null;
      const knownFirstName = briefing.contact ? realFirstName(briefing.contact.name) : null;
      if (!leadLine && !customOk && knownFirstName && lookingFor) {
        // The built-in opening ends with "How can I help you today?"; a returning caller hears
        // one question about what they were looking for instead of two questions in a row.
        const firstName = knownFirstName;
        opening =
          locale === "hi"
            ? `${withoutLastQuestion(baseOpening)} ${firstName} जी, ${lookingFor} अभी भी देख रहे हैं?`
            : call.direction === "OUTBOUND"
              ? `${withoutLastQuestion(baseOpening)} ${firstName}, calling about ${lookingFor} — still looking?`
              : `${withoutLastQuestion(baseOpening)} ${firstName}, still looking for ${lookingFor}?`;
      }
      const chosenVoices = Object.values((voice.voices ?? {}) as Record<string, string>);
      const ttsLabel = chosenVoices.some((v) => v.startsWith("koyal_"))
        ? "koyal"
        : chosenVoices.some((v) => v.includes("_"))
          ? "sarvam-v4"
          : "sarvam-v3";
      const providerConfig = `${speechProvider()}/${ttsLabel}/${ctx.advisor.model.name}`;
      // Only the tools this call can use: each description is sent with every model request.
      const propertyTalk = Boolean(voice.propertyTalk);
      // Owner, 10 Dec: never say "I'm connecting you" when nobody can take the call. Without a
      // real person on the transfer list working now, the call has no handover tool and the
      // advisor offers a call back from the team instead.
      const transferList = z.array(transferTargetSchema).catch([]).parse(voice.transferList);
      const hoursNow = (number?.workingHours as WorkingHours | null) ?? companyHours(advisor);
      const teamOnLine = teamAvailableNow(transferList, hoursNow, new Date());
      // v26+: the advisor is told who can join live, so "the founder" is never "a team member".
      const liveTeam = teamOnLine ? liveTeamNames(transferList, hoursNow, new Date()) : [];
      const tools = voiceToolSpecs({
        propertyTalk,
        service:
          SERVICE_PLAYBOOKS.has(briefing.playbookGoal) ||
          briefing.bookings.length > 0 ||
          briefing.upcomingVisits.length > 0 ||
          briefing.openServiceRequests.length > 0,
      }).filter((t) => teamOnLine || t.name !== "handoff_to_human");
      await tx.call.update({
        where: { id: call.id },
        data: {
          playbookGoal: briefing.playbookGoal,
          playbookStage: "opening",
          promptVersion: prompts.id,
          providerConfig,
          briefing: {
            ...briefing,
            toolNames: tools.map((t) => t.name),
            opening,
            ...(leadFollowUp ? { leadFollowUp, leadFollowUps } : {}),
            ...(openingTest ? { openingTest } : {}),
            speaker: { name: names.name, gender },
          } as unknown as Prisma.InputJsonValue,
        },
      });
      const system = buildVoiceSystem({
        prompts,
        propertyTalk,
        gender,
        names,
        advisor,
        briefing,
        teamOnLine,
        liveTeam,
        outBrief: outBrief ? { goal: outBrief.goal, context: outBrief.context } : null,
      });
      const usingFake = ctx.advisor.model.name.startsWith("fake");
      const session = call.advisorSessionId
        ? await tx.advisorSession.findUnique({ where: { id: call.advisorSessionId } })
        : null;
      // One person for the whole call (ADR 0071): every language gets a voice that speaks it,
      // keeping the opening voice, else the same person, else the same gender.
      const voices = callVoices(locale, (voice.voices ?? {}) as Record<string, string>);
      return {
        callId: call.id,
        callToken: signToken(secret, "call", { o: orgId, c: call.id }, CALL_TOKEN_TTL_MS),
        enabled: advisor.voiceMode !== "OFF" || call.testMode,
        testMode: call.testMode,
        mode: call.mode,
        direction: call.direction,
        locale,
        promptVersion: prompts.id,
        system,
        correction: prompts.correction,
        opening,
        tools,
        model: {
          provider: usingFake
            ? "fake"
            : ctx.advisor.model.name.startsWith("gemini:")
              ? "gemini"
              : "anthropic",
          name: usingFake
            ? ctx.advisor.model.name
            : ctx.advisor.model.name.replace(/^(anthropic|gemini):/, ""),
          maxTokens: Math.min(env.ADVISOR_MAX_TOKENS, 1024),
        },
        speech: {
          provider: call.mode === "BROWSER_TEXT" ? "fake" : speechProvider(),
          voices,
          speed: voice.speechSpeed,
          warmth: voice.speechWarmth,
          vadSensitivity: voice.vadSensitivity,
          noiseProfile: voice.noiseProfile,
        },
        playbookGoal: briefing.playbookGoal,
        playbookStage: "opening",
        briefing: briefing as unknown as Record<string, unknown>,
        phrases: Object.fromEntries(
          Object.keys(prompts.phrases).map((l) => [
            l,
            Object.fromEntries(
              Object.keys(prompts.phrases[l]!).map((k) => [
                k,
                asSpeaker(voicePhrase(prompts, k as never, l, names), l),
              ]),
            ),
          ]),
        ),
        cacheable,
        fillers: Object.fromEntries(
          Object.entries(prompts.fillers).map(([l, list]) => [l, list.map((f) => asSpeaker(f, l))]),
        ),
        pronunciations: (voice.pronunciations ?? []) as Array<{ term: string; say: string }>,
        limits: {
          maxCallMinutes: voice.maxCallMinutes,
          silencePromptSeconds: voice.silencePromptSeconds,
          silenceMaxPrompts: voice.silenceMaxPrompts,
        },
        recording,
        callerVerified: Boolean(session?.verifiedAt),
        honestHandover: prompts.honestHandover,
      };
    }

    /** Creates the advisor session for the call (one conversation record, as in chat). */
    async function openSession(tx: TenantTx, call: Call, verified: boolean) {
      const session = await tx.advisorSession.create({
        data: {
          organizationId: call.organizationId,
          channel: "VOICE",
          contactId: call.contactId,
          testerUserId: call.testMode ? call.requestedByUserId : null,
          verifiedAt: verified ? new Date() : null,
          verifiedBy: verified ? "CALLER_ID" : null,
          introducedAt: new Date(),
        },
      });
      await emitEvent(tx, {
        type: "advisor.session_started",
        organizationId: call.organizationId,
        payload: { sessionId: session.id, channel: "VOICE" },
        actor: SYSTEM_ACTOR,
      });
      return tx.call.update({
        where: { id: call.id },
        data: { advisorSessionId: session.id },
      });
    }

    /** A caller id matching a verified phone of the contact counts as verified (Prompt 6). */
    async function callerIdVerified(tx: TenantTx, contactId: string | null, phone: string | null) {
      if (!contactId || !phone) return false;
      const p = await tx.contactPhone.findFirst({ where: { contactId, e164: phone } });
      return Boolean(p?.isVerified);
    }

    app.post(
      "/internal/voice/calls/inbound",
      {
        schema: {
          tags,
          summary:
            "Voice agent: an incoming phone call (matched to its company by the dialled number)",
          body: z.object({
            roomName: z.string().min(1).max(200),
            dialledNumber: z.string().min(5).max(30),
            callerNumber: z.string().max(30).nullable().default(null),
            providerCallId: z.string().max(200).nullable().default(null),
          }),
          response: { 200: startSchema },
        },
      },
      async (req) => {
        service(req);
        const dialled = normalizePhone(req.body.dialledNumber);
        const rows = dialled
          ? await db.prisma.$queryRaw<
              {
                organization_id: string;
                phone_number_id: string;
                purpose: string;
                status: string;
              }[]
            >`SELECT organization_id, phone_number_id, purpose::text AS purpose, status::text AS status
                FROM voice_number_lookup(${dialled})`
          : [];
        const match = rows[0];
        if (!match || match.status !== "ACTIVE" || match.purpose !== "INBOUND_ADVISOR") {
          // Logged without the numbers themselves.
          req.log.warn(
            { known: Boolean(match) },
            "voice: incoming call to an unknown or inactive number rejected",
          );
          throw new AppError(ErrorCode.NOT_FOUND);
        }
        const orgId = match.organization_id;
        const caller = req.body.callerNumber ? normalizePhone(req.body.callerNumber) : null;
        return db.withContext(sys(orgId), async (tx) => {
          const existing = await tx.call.findUnique({ where: { roomName: req.body.roomName } });
          if (existing) return startPayload(tx, existing);
          const who = caller ? await contactForCaller(tx, orgId, caller, SYSTEM_ACTOR) : null;
          let call = await tx.call.create({
            data: {
              organizationId: orgId,
              direction: "INBOUND",
              mode: "PHONE",
              status: "IN_PROGRESS",
              fromNumber: caller,
              toNumber: dialled,
              phoneNumberId: match.phone_number_id,
              contactId: who?.contactId ?? null,
              enquiryId: who?.enquiryId ?? null,
              roomName: req.body.roomName,
              providerCallId: req.body.providerCallId,
              answeredAt: new Date(),
            },
          });
          const voice = await getVoiceSettings(tx, orgId);
          if (voice.recordingEnabled) {
            call = await tx.call.update({
              where: { id: call.id },
              data: { recordingState: "RECORDING" },
            });
          }
          call = await openSession(
            tx,
            call,
            await callerIdVerified(tx, call.contactId, caller ?? null),
          );
          await emitEvent(tx, {
            type: "call.started",
            organizationId: orgId,
            payload: { callId: call.id, direction: "INBOUND" },
            actor: SYSTEM_ACTOR,
          });
          return startPayload(tx, call);
        });
      },
    );

    app.post(
      "/internal/voice/calls/:callId/start",
      {
        schema: {
          tags,
          summary:
            "Voice agent: an outgoing or browser call it was dispatched to (call id from room metadata)",
          params: z.object({ callId: z.uuid() }),
          response: { 200: startSchema },
        },
      },
      async (req) => {
        service(req);
        const rows = await db.prisma.$queryRaw<{ organization_id: string }[]>`
          SELECT organization_id FROM voice_call_lookup(${req.params.callId}::uuid, NULL)`;
        const orgId = rows[0]?.organization_id;
        if (!orgId) throw new AppError(ErrorCode.NOT_FOUND);
        return db.withContext(sys(orgId), async (tx) => {
          let call = await tx.call.findUniqueOrThrow({ where: { id: req.params.callId } });
          if (call.endedAt) throw new AppError(ErrorCode.NOT_FOUND);
          const voice = await getVoiceSettings(tx, orgId);
          if (call.status === "RINGING") {
            call = await tx.call.update({
              where: { id: call.id },
              data: {
                status: "IN_PROGRESS",
                answeredAt: new Date(),
                recordingState:
                  voice.recordingEnabled && call.mode !== "BROWSER_TEXT" ? "RECORDING" : "OFF",
              },
            });
            await emitEvent(tx, {
              type: "call.started",
              organizationId: orgId,
              payload: { callId: call.id, direction: call.direction },
              actor: SYSTEM_ACTOR,
            });
          }
          if (!call.advisorSessionId) {
            // Outgoing to the contact's own number: verified when that number is verified.
            call = await openSession(
              tx,
              call,
              await callerIdVerified(tx, call.contactId, call.toNumber),
            );
          }
          return startPayload(tx, call);
        });
      },
    );

    app.post(
      "/internal/voice/calls/:callId/caller",
      {
        schema: {
          tags,
          summary: "Voice agent: what the caller said (final transcript); returns what to do",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            text: z.string().trim().min(1).max(2000),
            sttFinalMs: z.number().int().min(0).max(600_000).nullable().default(null),
            locale: z.string().max(10).nullable().default(null),
            bargeIn: z.boolean().default(false),
            /** The end of the advisor's last reply that the caller talked over and never heard. */
            unheard: z.string().max(2000).nullable().default(null),
            /** A head start (owner, 16 Dec: "it should be instant"): the same answer, but
             * nothing is saved (the transaction is rolled back). The voice agent asks while the
             * caller pauses, starts the model on it, and sends the turn again once it is final. */
            draft: z.boolean().default(false),
          }),
          response: {
            200: z.object({
              seq: z.number().int(),
              locale: z.string(),
              /** SAY: speak sayFirst and nothing else this turn (no model).
               *  SCREENED: screener answered; speak screenerIntro and enter hold mode.
               *  HOLD: screener still talking while holding; stay silent. */
              action: z.enum([
                "RESPOND",
                "SAY",
                "HOLD",
                "SCREENED",
                "HANDOVER",
                "END_DONT_CALL",
                "END_VOICEMAIL",
                // Say sayFirst, then hang up (an abusive caller, v14+).
                "END",
              ]),
              reason: z.string().nullable(),
              playbookStage: z.string().optional(),
              objectionHint: z.string().nullable().optional(),
              /** Say this first (sensitive number warning, recording stopped). */
              sayFirst: z.array(z.string()),
              stopRecording: z.boolean(),
              /** The caller's words for the model: masked, inside the turn's context block. */
              modelMessage: z.string(),
            }),
          },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const prompts = voicePrompts();
        const draft = req.body.draft;
        try {
          return await db.withContext(sys(c.orgId), async (tx) => {
            const out = await callerTurn(tx);
            // A draft keeps nothing: every write of this turn is rolled back.
            if (draft) throw new DraftRollback(out);
            return out;
          });
        } catch (e) {
          if (e instanceof DraftRollback) return e.result as Awaited<ReturnType<typeof callerTurn>>;
          throw e;
        }
        async function callerTurn(tx: Parameters<Parameters<typeof db.withContext>[1]>[0]) {
          const call = await liveCall(tx, c.callId);
          if (call.endedAt) throw new AppError(ErrorCode.CONFLICT);
          const org = await tx.organization.findUniqueOrThrow({ where: { id: c.orgId } });
          const settings = await loadSettings(tx, c.orgId);
          const session = call.advisorSessionId
            ? await tx.advisorSession.findUnique({ where: { id: call.advisorSessionId } })
            : null;
          const text = req.body.text;
          const redacted = redactForTranscript(text);

          // Language: set by the first turn, changed only when the caller plainly changes
          // (chooseCallLocale): a misheard short reply never switches the call.
          const previous = await tx.callTurn.findFirst({
            where: { callId: call.id, speaker: "CALLER" },
            orderBy: { seq: "desc" },
            select: { text: true, locale: true },
          });
          // The call opened in English (or the language a person set for the contact); the
          // first reply switches it only by the same rule as later ones (owner, 10 Dec: a
          // "yes" was answered in Hindi; only a caller who speaks another language switches).
          const opened = openingLocale(
            call.contactId
              ? await tx.contact.findUnique({
                  where: { id: call.contactId },
                  select: { preferredLocale: true, preferredLocaleSource: true },
                })
              : null,
          );
          const chosen = chooseCallLocale({
            text,
            previous: previous ?? { text: "", locale: opened },
            sttLocale: req.body.locale,
            fallback: opened,
          });
          // The answer to "Would you like to talk in X?" (v20): yes, or a reply in X, switches;
          // no stays; anything else is decided by the usual rules above.
          const pendingOffer = ((call.briefing ?? {}) as { languageOffer?: LanguageOffer })
            .languageOffer;
          const answered = pendingOffer ? answerToLanguageOffer(text, pendingOffer) : null;
          const locale = answered ?? chosen.locale;
          const detected = chosen.detected;

          const nextStage = advancePlaybookStage({
            currentStage: (call.playbookStage as PlaybookStage | null) ?? "opening",
            direction: call.direction,
            callerText: text,
            toolsExecuted: [],
            hasNextStep: Boolean(call.nextStep),
          });
          const objKey = detectObjection(text);
          const objectionHint = objKey ? (loadObjections(locale).objections[objKey] ?? null) : null;

          const seq = await appendCallTurn(tx, call, {
            speaker: "CALLER",
            text: redacted.text,
            locale,
            sttFinalMs: req.body.sttFinalMs,
            playbookStage: nextStage,
            bargeIn: req.body.bargeIn,
          });
          const languages = call.languages.includes(locale)
            ? call.languages
            : [...call.languages, locale];
          const briefingData = {
            ...((call.briefing ?? {}) as Record<string, unknown>),
          } as {
            speaker?: { name?: string; gender?: "MALE" | "FEMALE" };
            leadFollowUp?: unknown;
            leadFollowUps?: Record<string, string>;
            leadFollowUpDone?: boolean;
            opening?: unknown;
            screeningState?: "HOLD" | "DONE";
            screened?: boolean;
            languageOffer?: LanguageOffer;
            languageAsked?: boolean;
            pendingBudget?: PendingBudget;
          };
          let briefingChanged = false;
          // What was heard, asked and answered so far, kept by code (ADR 0096).
          const callLines = prompts.callTracking
            ? await tx.callTurn.findMany({
                where: { callId: call.id },
                orderBy: { seq: "asc" },
                select: { speaker: true, text: true },
              })
            : [];
          const waiting = prompts.callTracking ? briefingData.pendingBudget : undefined;
          if (waiting) {
            const verdict = settleBudget(waiting, callLines.slice(0, -1), text, req.body.unheard);
            if (verdict !== "KEEP") {
              delete briefingData.pendingBudget;
              briefingChanged = true;
            }
            if (verdict === "SAVE" && call.contactId && !call.testMode) {
              await saveCallFacts(tx, c.orgId, call.contactId, waiting, {
                actor: ACTOR,
                lead: { source: "CALL", sourceDetail: "AI advisor" },
              });
            }
          }
          if (briefingData.languageOffer) {
            delete briefingData.languageOffer;
            briefingChanged = true;
          }
          const speaker = briefingData.speaker;
          const gender = speaker?.gender ?? "FEMALE";
          const names = {
            name: speaker?.name ?? safeSetting(settings.advisorName, 40),
            company: spokenCompanyName(org.name),
          };
          const sayFirst: string[] = [];
          let stopRecording = false;
          let action:
            | "RESPOND"
            | "SAY"
            | "HOLD"
            | "SCREENED"
            | "HANDOVER"
            | "END_DONT_CALL"
            | "END_VOICEMAIL"
            | "END" = "RESPOND";
          let reason: string | null = null;
          let personAsked = false;
          const callerTurnCount = await tx.callTurn.count({
            where: { callId: call.id, speaker: "CALLER" },
          });
          // An answering machine or call-screening assistant picked up an outgoing call.
          const firstWords = call.direction === "OUTBOUND" && callerTurnCount <= 1;
          const inHold = call.direction === "OUTBOUND" && briefingData.screeningState === "HOLD";
          const canScreen =
            call.direction === "OUTBOUND" &&
            briefingData.screeningState !== "DONE" &&
            callerTurnCount <= 3;

          if (inHold) {
            if (detectScreenerUnavailable(text) || detectVoicemail(text)) {
              action = "END_VOICEMAIL";
              reason = "CALL_SCREENER";
              briefingData.screeningState = "DONE";
              briefingChanged = true;
              await appendCallTurn(tx, call, {
                speaker: "SYSTEM",
                text: "The call-screening assistant reported the person is unavailable; ended without leaving a message.",
              });
            } else if (detectCallScreener(text)) {
              action = "HOLD";
              reason = null;
            } else {
              briefingData.screeningState = "DONE";
              briefingChanged = true;
              await appendCallTurn(tx, call, {
                speaker: "SYSTEM",
                text: "A person answered after call screening; starting the normal opening.",
              });
              action = "SAY";
              sayFirst.push(
                typeof briefingData.opening === "string"
                  ? briefingData.opening
                  : forSpeaker(voicePhrase(prompts, "opening", locale, names), locale, gender),
              );
            }
          } else if (canScreen && detectCallScreener(text)) {
            action = "SCREENED";
            reason = "CALL_SCREENER";
            briefingData.screeningState = "HOLD";
            briefingData.screened = true;
            briefingChanged = true;
            sayFirst.push(
              forSpeaker(voicePhrase(prompts, "screenerIntro", locale, names), locale, gender),
            );
            await appendCallTurn(tx, call, {
              speaker: "SYSTEM",
              text: "A call-screening assistant answered; the advisor introduced itself and waited.",
            });
          } else if (
            (firstWords && detectVoicemail(text)) ||
            (call.direction === "OUTBOUND" && detectMachineAnytime(text))
          ) {
            action = "END_VOICEMAIL";
            reason = "VOICEMAIL";
          } else if (detectDontCall(text)) {
            action = "END_DONT_CALL";
            reason = "DONT_CALL";
            if (call.contactId && !call.testMode) {
              for (const purpose of ["MARKETING", "SERVICE"] as const) {
                await recordConsent(
                  tx,
                  c.orgId,
                  {
                    contactId: call.contactId,
                    channel: "CALL",
                    purpose,
                    status: "WITHDRAWN",
                    source: "VOICE_CALL",
                    evidence: `Caller asked not to be called again during call ${call.id}: "${redacted.text.slice(0, 200)}"`,
                  },
                  ACTOR,
                );
              }
            }
          } else {
            if (detectRecordingObjection(text) && call.recordingState !== "OBJECTED") {
              stopRecording = true;
              sayFirst.push(
                forSpeaker(voicePhrase(prompts, "recordingStopped", locale, names), locale, gender),
              );
              await tx.call.update({
                where: { id: call.id },
                data: { recordingState: "OBJECTED" },
              });
              await appendCallTurn(tx, call, {
                speaker: "SYSTEM",
                text: "The caller objected to recording; recording stopped for this call.",
              });
            }
            if (redacted.found.some((k) => k !== "OTP")) {
              sayFirst.push(
                forSpeaker(voicePhrase(prompts, "sensitiveStop", locale, names), locale, gender),
              );
            }
            const signals = inspectMessage(text);
            if (signals.injection) {
              req.log.warn({ callId: call.id }, "voice: prompt injection attempt detected");
            }
            // v26+: asking for a person goes to the model, told who can join (ADR 0098): "connect
            // me with your founder" got "connecting you to a team member" (owner, 25 Dec).
            personAsked = prompts.honestHandover && signals.humanRequested;
            const direct: Array<[boolean, string]> = [
              [signals.humanRequested && !personAsked, "CUSTOMER_ASKED"],
              [signals.legalOrTax, "LEGAL_OR_TAX"],
              [signals.complaint, "COMPLAINT"],
              [signals.angry, "ANGRY"],
            ];
            const hit = direct.find(([h]) => h);
            if (signals.abusive) {
              // Abuse: one short polite goodbye and the call ends (owner, 11 Dec: "Chal rakh
              // <abuse>" got "I understand" and the call went on). Nobody is rung for it and
              // consent is unchanged: only the person's own words withdraw it.
              action = "END";
              reason = "ABUSE";
              sayFirst.push(
                forSpeaker(voicePhrase(prompts, "abuseGoodbye", locale, names), locale, gender),
              );
              await appendCallTurn(tx, call, {
                speaker: "SYSTEM",
                text: "The caller was abusive; the advisor said a polite goodbye and ended the call.",
              });
            } else if (hit) {
              action = "HANDOVER";
              reason = hit[1];
            } else if ((await monthSpend(tx, new Date())) >= settings.monthlyBudgetMinor) {
              action = "HANDOVER";
              reason = "BUDGET";
            }
          }

          // Lead call, second beat: the opening only asked "am I speaking with X?". A short yes
          // (or "who is this?") hears the fixed lead line at once, with no model in between;
          // anything else goes to the model with a note on what to do.
          let whoNote = "";
          const followUp = briefingData.leadFollowUp;
          if (
            action === "RESPOND" &&
            typeof followUp === "string" &&
            !briefingData.leadFollowUpDone &&
            (callerTurnCount <= 1 || briefingData.screeningState === "DONE")
          ) {
            briefingData.leadFollowUpDone = true;
            briefingChanged = true;
            const kind = classifyWhoReply(text);
            // The line in the call's language now; calls started before 16 Dec have only the
            // opening language's.
            const inLanguage =
              briefingData.leadFollowUps?.[locale] ??
              (briefingData.leadFollowUps ? null : locale === opened ? followUp : null);
            if (kind === "CONFIRMED" && sayFirst.length === 0 && inLanguage) {
              action = "SAY";
              sayFirst.push(inLanguage);
            } else if (kind === "CONFIRMED" && !inLanguage) {
              // A language with no fixed lead line ("ಹಾ ಹೇಳಿ"): the model says it in theirs.
              whoNote = `They said yes to "am I speaking with X?" in ${languageName(locale)}. In ${languageName(locale)}, introduce yourself and the reason for the call in two short sentences, using only these facts: "${followUp}"`;
            } else if (kind === "WRONG_PERSON") {
              whoNote =
                "You opened by asking whether you are speaking with the person by name; this answer may mean it is the wrong person. Apologise briefly and ask once whether you have the right number. Share nothing about their enquiry with anyone else; if it is the wrong person, end politely.";
            } else if (kind === "BAD_TIME") {
              whoNote =
                "You opened by asking for the person by name; they say it is a bad time. Say in one short sentence who you are and from which company, then ask when to call back.";
            } else {
              whoNote = `You opened by asking for the person by name. React briefly to what they said, then introduce yourself and the reason for the call using only these facts: "${followUp}"`;
            }
          }

          // Unsure of the language (owner, 11 Dec): a short reply hinting at another language
          // gets one question per call, in that language and then in the call's own.
          const offerTo =
            action === "RESPOND" && sayFirst.length === 0 && !pendingOffer
              ? languageToOffer({
                  text,
                  detected,
                  locale,
                  before: previous?.locale ?? opened,
                  alreadyAsked: Boolean(briefingData.languageAsked),
                })
              : null;
          if (
            offerTo &&
            prompts.phrases[offerTo]?.languageOffer &&
            prompts.phrases[locale]?.languageStay
          ) {
            action = "SAY";
            sayFirst.push(
              `${forSpeaker(voicePhrase(prompts, "languageOffer", offerTo, names), offerTo, gender)} ${forSpeaker(voicePhrase(prompts, "languageStay", locale, names), locale, gender)}`,
            );
            briefingData.languageAsked = true;
            briefingData.languageOffer = { to: offerTo, from: locale as Locale };
            briefingChanged = true;
            await appendCallTurn(tx, call, {
              speaker: "SYSTEM",
              text: `Unsure of the caller's language: the advisor asked whether to talk in ${languageName(offerTo)}.`,
            });
          }

          // Masked for the model; the placeholders' values stay sealed with the company key.
          const vault = await vaultOf(tx, call);
          const masked = maskForModel(text, vault);
          await tx.call.update({
            where: { id: call.id },
            data: {
              languages,
              playbookStage: nextStage,
              sealedVault: await ctx.encryption.encrypt(tx, c.orgId, sealVault(vault)),
              ...(briefingChanged ? { briefing: briefingData as Prisma.InputJsonValue } : {}),
            },
          });
          if (session) {
            await tx.advisorSession.update({
              where: { id: session.id },
              data: { locale, lastCustomerAt: new Date(), turnCount: { increment: 1 } },
            });
          }
          // Contact language: fill an empty (company default) one; otherwise suggest it.
          // Only a turn the call's language agrees with counts (a misheard one never does).
          const confident = detected.locale === locale && detected.confidence >= 0.6;
          if (call.contactId && confident && !call.testMode) {
            const contact = await tx.contact.findUnique({ where: { id: call.contactId } });
            if (contact && contact.preferredLocale !== locale) {
              if (contact.preferredLocaleSource === "DEFAULT") {
                await tx.contact.updateMany({
                  where: { id: contact.id, preferredLocaleSource: "DEFAULT" },
                  data: { preferredLocale: locale, preferredLocaleSource: "AI_ADVISOR" },
                });
              } else {
                const pending = await tx.contactSuggestion.findFirst({
                  where: { contactId: contact.id, field: "preferredLocale", status: "PENDING" },
                });
                if (!pending || JSON.stringify(pending.suggestedValue) !== JSON.stringify(locale)) {
                  await tx.contactSuggestion.create({
                    data: {
                      organizationId: c.orgId,
                      contactId: contact.id,
                      field: "preferredLocale",
                      currentValue: contact.preferredLocale ?? Prisma.JsonNull,
                      suggestedValue: locale,
                      source: "AI_ADVISOR",
                    },
                  });
                }
              }
            }
          }
          // The question the caller is answering: a reply that does not answer it must not get
          // the same question again word for word (10 Dec replays: "Which BHK?" three times).
          const asked = (
            await tx.callTurn.findMany({
              where: { callId: call.id, speaker: "AGENT" },
              orderBy: { seq: "desc" },
              take: 3,
              select: { text: true },
            })
          ).find((t) => t.text.trim().endsWith("?") && !/still there/i.test(t.text))?.text;
          // A question the caller talked over was never asked as far as they know.
          const cutOff = cutOffNote(req.body.unheard, asked);
          const lastAsked = cutOff.lastAsked;
          const enquiry = call.contactId
            ? await tx.enquiry.findFirst({
                where: { contactId: call.contactId, status: { in: ["NEW", "ACTIVE", "ON_HOLD"] } },
                orderBy: { createdAt: "desc" },
              })
            : null;
          // v26+: right after a failed transfer the model reads what the caller wants next (owner,
          // 25 Dec: "I don't want team members, I want the founder" ended the call as "no call back").
          const transferNote = prompts.honestHandover ? await afterTransferNote(tx, call) : "";
          const modelMessage = fill(prompts.context, {
            channel: "phone call (speech)",
            today: istNowLabel(new Date()),
            isNew: "no",
            verified: session?.verifiedAt ? "yes" : "no",
            // Named in full and said as a rule: "en" alone lost to a Hindi briefing (10 Dec).
            languageStyle: `${languageName(locale)}${detected.mixed ? " (mixed with English)" : ""}, spoken. Answer only in ${languageName(locale)}${locale !== "en" && locale !== "hi" ? `, in ${languageName(locale)} script, never in Hindi, even if they say they do not understand` : locale === "en" ? ", even if earlier replies were in Hindi" : ""}`,
            requirement: enquiry ? JSON.stringify(enquiry.requirement ?? {}) : "nothing yet",
            notes: [
              call.contactId ? "" : "The caller is not identified yet.",
              looksMisheard(text, detected, locale)
                ? 'These words were probably misheard (another script). If they do not clearly answer your question, ask them to say it once more; never guess a place, size or amount from them (10 Dec: a misheard answer became "Chennai"). Never mention languages.'
                : "",
              whoNote,
              personAsked
                ? "They asked for a person. Answer that first, as \"Team on this call\" in your instructions says: if who they want can join live, say whom you are connecting them to and use handoff_to_human in this reply; anyone else, say honestly they can't join this call and offer that person's call back."
                : "",
              transferNote,
              `Current playbook stage: ${nextStage}.`,
              askedLanguage(text)
                ? `The caller wants ${languageName(locale)}: from this reply on, answer only in ${languageName(locale)} ("Why are you talking in Hindi?" means they want English).`
                : "",
              cutOff.note,
              ...(prompts.callTracking
                ? trackerNotes(
                    trackCall(callLines, req.body.unheard),
                    text,
                    locale,
                    briefingData.pendingBudget ? budgetWords(briefingData.pendingBudget) : null,
                  )
                : []),
              whichProjectNote(text, call.briefing),
              recordingTruthNote(
                text,
                call.recordingState === "RECORDING" && !stopRecording && !call.testMode,
              ) ?? "",
              lastAsked
                ? `Your last question was: "${lastAsked.slice(0, 160)}". If their words do not answer it, never ask it again word for word: answer what they asked first (why you are calling, who you are), or for half a sentence say "Yes, go on?".`
                : "",
              objectionHint
                ? `Suggested gentle objection response: "${forSpeaker(objectionHint, locale, gender)}"`
                : "",
              redacted.found.some((k) => k !== "OTP")
                ? "The caller started saying a sensitive number; it was removed and they were asked not to share it."
                : "",
            ]
              .filter(Boolean)
              .join("\n"),
            message: masked.text,
          });
          return {
            seq,
            locale,
            action,
            reason,
            playbookStage: nextStage,
            objectionHint: objectionHint ? forSpeaker(objectionHint, locale, gender) : null,
            sayFirst,
            stopRecording,
            modelMessage,
          };
        }
      },
    );

    app.post(
      "/internal/voice/calls/:callId/tools/:name",
      {
        schema: {
          tags,
          summary: "Voice agent: run one tool for this call (same gateway and checks as chat)",
          params: z.object({ callId: z.uuid(), name: z.string().min(1).max(60) }),
          body: z.object({
            input: z.record(z.string(), z.unknown()).default({}),
            locale: z.string().max(10).default("en"),
          }),
          response: {
            200: z.object({
              ok: z.boolean(),
              result: z.unknown(),
              errorCode: z.string().nullable(),
              handover: z
                .object({
                  reason: z.string(),
                  summary: z.string().nullable(),
                  needs: z.string().nullable(),
                })
                .nullable(),
              ms: z.number().int(),
            }),
          },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const refused = (error: string, note?: string) => ({
          ok: false,
          result: note ? { error, note } : { error },
          errorCode: error,
          handover: null,
          ms: 0,
        });
        if (!voiceToolSpecs().some((t) => t.name === req.params.name)) {
          return refused("NOT_ALLOWED");
        }
        const { call, session, vault, lastCaller } = await db.withContext(
          sys(c.orgId),
          async (tx) => {
            const call = await liveCall(tx, c.callId);
            if (call.endedAt || !call.advisorSessionId)
              throw new AppError(ErrorCode.ADVISOR_TOKEN_INVALID);
            const session = await tx.advisorSession.findUniqueOrThrow({
              where: { id: call.advisorSessionId },
            });
            const lastCaller = await tx.callTurn.findFirst({
              where: { callId: call.id, speaker: "CALLER" },
              orderBy: { seq: "desc" },
              select: { text: true },
            });
            return { call, session, vault: await vaultOf(tx, call), lastCaller };
          },
        );
        // The call offers only its own tools (ADR 0079): a lead call has no property tools.
        const offered = (call.briefing as { toolNames?: unknown } | null)?.toolNames;
        if (Array.isArray(offered) && !offered.includes(req.params.name)) {
          return refused("NOT_ALLOWED");
        }
        // "Angry" is the caller's state, not the model's guess: a caller who only corrected a
        // mistake ("Baner is not in Bangalore") was handed to a closed office on 10 Dec.
        const input = req.body.input as { reason?: unknown } | null;
        if (req.params.name === "handoff_to_human" && input?.reason === "ANGRY") {
          const sig = inspectMessage(lastCaller?.text ?? "");
          if (!sig.angry && !sig.abusive && !sig.humanRequested && !sig.complaint) {
            return refused(
              "NOT_NEEDED",
              "The caller did not ask for a person. Apologise in a few words if something went wrong, put it right, and continue the call; or offer a call from the team at a time they choose.",
            );
          }
        }
        // v26+: one transfer per call (ADR 0098); the model hears why and answers the caller.
        if (req.params.name === "handoff_to_human" && voicePrompts().honestHandover) {
          const h = (call.handover ?? {}) as Record<string, unknown>;
          if (h.result === "DIALLING" || FAILED_TRANSFER.has(String(h.result))) {
            return refused(
              "ALREADY_TRIED",
              h.result === "DIALLING"
                ? "The transfer is already ringing. Ask them to stay on the line in a few words; never start another."
                : "The transfer already did not go through in this call; never try again. Answer what they want: offer a call back from the person they asked for, ask when they are free and book schedule_callback.",
            );
          }
        }
        const locale = isSupportedLocale(req.body.locale)
          ? req.body.locale
          : (session.locale ?? "en");
        // Saved only if the caller said it, and a budget only once they heard it back (ADR
        // 0096): the first amount saved stays, so a misheard one could not be put right.
        let toolInput: Record<string, unknown> = req.body.input;
        let saveNote: string | null = null;
        if (req.params.name === "update_requirements" && voicePrompts().callTracking) {
          const kept = await db.withContext(sys(c.orgId), (tx) =>
            keepWhatWasSaid(tx, call.id, toolInput, locale),
          );
          toolInput = kept.input;
          saveNote = kept.note;
          if (saveNote && !Object.keys(toolInput).length) {
            return {
              ok: true,
              result: { savedFields: [], note: saveNote },
              errorCode: null,
              handover: null,
              ms: 0,
            };
          }
        }
        const effects = emptyEffects();
        const now = new Date();
        const result = await executeTool(
          {
            db,
            vault,
            orgId: c.orgId,
            session: {
              id: session.id,
              channel: "VOICE",
              contactId: session.contactId,
              verified: Boolean(session.verifiedAt),
              locale,
              conversationId: null,
              widgetSessionId: null,
            },
            customerMessage: { id: null, text: "" },
            now,
            // Talk to the advisor: tools read real data, nothing is saved or sent.
            dryRun: call.testMode,
            actor: ACTOR,
            services: ctx.advisor.services,
            effects,
          },
          req.params.name,
          toolInput,
        );
        if (effects.injectedSources.length) {
          req.log.warn(
            { callId: call.id },
            "voice: instructions found in knowledge passages were withheld",
          );
        }
        if (!result.ok && result.errorCode === "TOOL_ERROR") {
          req.log.error({ tool: result.name, callId: call.id }, "voice tool failed");
        }
        const output = result.ok
          ? {
              ...(addSpeakable(result.output, locale, now) as Record<string, unknown>),
              ...(saveNote ? { note: saveNote } : {}),
            }
          : JSON.parse(result.content);
        await db.withContext(sys(c.orgId), async (tx) => {
          await tx.callToolUse.create({
            data: {
              organizationId: c.orgId,
              callId: call.id,
              name: result.name,
              ok: result.ok,
              output: result.ok
                ? (JSON.parse(JSON.stringify(output)) as Prisma.InputJsonValue)
                : Prisma.JsonNull,
              errorCode: result.errorCode,
              durationMs: result.ms,
            },
          });
          if (effects.verifiedContactId) {
            await tx.call.update({
              where: { id: call.id },
              data: { contactId: effects.verifiedContactId },
            });
          }
        });
        return {
          ok: result.ok,
          result: output,
          errorCode: result.errorCode,
          handover: effects.handover,
          ms: result.ms,
        };
      },
    );

    app.post(
      "/internal/voice/calls/:callId/check",
      {
        schema: {
          tags,
          summary:
            "Voice agent: grounding check of one sentence before it is spoken (target < 50 ms)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            text: z.string().min(1).max(2000),
            /** The second try of this turn: a repeated question is let through rather than
             * leave the caller in silence (facts are checked just the same). */
            retried: z.boolean().default(false),
          }),
          response: {
            200: z.object({
              ok: z.boolean(),
              checked: z.number().int(),
              misses: z.array(z.object({ kind: z.string(), text: z.string() })),
              /** A goodbye as the turn's last line: NOW ends the call once it is spoken (the
               * caller said they were done); WAIT listens a few seconds first. */
              closing: z.enum(["NOW", "WAIT"]).nullable(),
              ms: z.number(),
            }),
          },
        },
      },
      async (req) => {
        const started = performance.now();
        const c = callAuth(req, req.params.callId);
        let lastCaller: string | null = null;
        const report = await db.withContext(sys(c.orgId), async (tx) => {
          await liveCall(tx, c.callId); // the token's company must own the call
          const [tools, callerLines, settings] = await Promise.all([
            tx.callToolUse.findMany({
              where: { callId: c.callId, ok: true },
              select: { name: true, output: true },
            }),
            tx.callTurn.findMany({
              where: { callId: c.callId, speaker: "CALLER" },
              select: { text: true, locale: true },
              orderBy: { seq: "asc" },
            }),
            loadSettings(tx, c.orgId),
          ]);
          lastCaller = callerLines.at(-1)?.text ?? null;
          const locale = callerLines.at(-1)?.locale ?? null;
          const tracked =
            voicePrompts().callTracking && !req.body.retried && req.body.text.includes("?")
              ? repeatedQuestion(
                  req.body.text,
                  await tx.callTurn.findMany({
                    where: { callId: c.callId },
                    select: { speaker: true, text: true },
                    orderBy: { seq: "asc" },
                  }),
                  lastCaller,
                )
              : null;
          if (tracked) {
            return { ok: false, checked: 0, misses: [{ kind: "REPEATED", text: tracked }] };
          }
          // "Yes, the water is good": only a property tool could know that (ADR 0096).
          const madeUp =
            voicePrompts().callTracking && !tools.some((t) => PROPERTY_TOOLS.has(t.name))
              ? madeUpAnswer(req.body.text, lastCaller)
              : null;
          if (madeUp) {
            return { ok: false, checked: 0, misses: [{ kind: "CLAIM", text: madeUp }] };
          }
          return checkSpokenSentence(req.body.text, {
            toolResults: tools.map((t) => t.output),
            callerText: callerLines.map((l) => l.text).join("\n"),
            context: [
              String(settings.humanReplyMinutes),
              String(Math.floor(settings.workStartMinute / 60)),
              String(Math.floor(settings.workEndMinute / 60)),
            ],
            locale,
          });
        });
        return {
          ...report,
          closing: report.ok ? closingOf(req.body.text, lastCaller) : null,
          ms: Math.round((performance.now() - started) * 10) / 10,
        };
      },
    );

    app.post(
      "/internal/voice/calls/:callId/agent",
      {
        schema: {
          tags,
          summary: "Voice agent: what the agent said (with speed measurements and model usage)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            text: z.string().max(4000),
            locale: z.string().max(10).nullable().default(null),
            grounding: z
              .enum(["NOT_NEEDED", "PASSED", "PASSED_ON_RETRY", "FAILED"])
              .default("NOT_NEEDED"),
            misses: z.array(z.string().max(200)).max(20).default([]),
            interrupted: z.boolean().default(false),
            metrics: metricsSchema.default({
              endOfSpeechMs: null,
              turnDecisionMs: null,
              sttFinalMs: null,
              llmFirstTokenMs: null,
              groundingMs: null,
              ttsFirstAudioMs: null,
              networkMs: null,
              callerSideMs: null,
              totalMs: null,
            }),
            usage: z
              .object({
                model: z.string().max(100),
                inputTokens: z.number().int().min(0),
                outputTokens: z.number().int().min(0),
                /** Of inputTokens, read from the model's prompt cache (billed at a tenth). */
                cachedInputTokens: z.number().int().min(0).default(0),
              })
              .nullable()
              .default(null),
            speaker: z.enum(["AGENT", "SYSTEM"]).default("AGENT"),
          }),
          response: { 200: z.object({ seq: z.number().int() }) },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const b = req.body;
        return db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          const cost = b.usage
            ? estimateCostPaise(
                b.usage.model,
                {
                  // Cached tokens are part of the prompt count but billed at the cache price.
                  inputTokens: Math.max(0, b.usage.inputTokens - b.usage.cachedInputTokens),
                  outputTokens: b.usage.outputTokens,
                  cacheReadTokens: Math.min(b.usage.cachedInputTokens, b.usage.inputTokens),
                  cacheWriteTokens: 0,
                },
                ctx.advisor.usdToInr,
              )
            : 0n;
          const seq = await appendCallTurn(tx, call, {
            speaker: b.speaker,
            text: redactAgentLine(b.text) + (b.interrupted ? " …" : ""),
            locale: b.locale,
            endOfSpeechMs: b.metrics.endOfSpeechMs,
            turnDecisionMs: b.metrics.turnDecisionMs,
            llmFirstTokenMs: b.metrics.llmFirstTokenMs,
            groundingMs: b.metrics.groundingMs,
            ttsFirstAudioMs: b.metrics.ttsFirstAudioMs,
            networkMs: b.metrics.networkMs,
            callerSideMs: b.metrics.callerSideMs,
            totalMs: b.metrics.totalMs,
            sttFinalMs: b.metrics.sttFinalMs,
            grounding: b.speaker === "AGENT" ? b.grounding : null,
            groundingMisses: b.misses,
            inputTokens: b.usage?.inputTokens ?? 0,
            outputTokens: b.usage?.outputTokens ?? 0,
          });
          if (cost > 0n) {
            await tx.call.update({
              where: { id: call.id },
              data: { modelMinor: { increment: cost } },
            });
            if (call.advisorSessionId) {
              await tx.advisorSession.update({
                where: { id: call.advisorSessionId },
                data: { costMinor: { increment: cost } },
              });
            }
          }
          return { seq };
        });
      },
    );

    app.post(
      "/internal/voice/calls/:callId/transfer",
      {
        schema: {
          tags,
          summary: "Voice agent: who to transfer the caller to (null outside working hours)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            reason: z.string().max(40),
            needs: z.string().max(300).nullable().default(null),
            locale: z.string().max(10).default("en"),
          }),
          response: {
            200: z.object({
              target: transferTargetSchema.pick({ name: true, phone: true }).nullable(),
              outsideHours: z.boolean(),
              whisper: z.string(),
              callingNumber: z.string().nullable(),
              /** v26+: the line to say, naming the person ("connecting you to Radhe"). */
              say: z.string().nullable(),
            }),
          },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        return db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          const settings = await loadSettings(tx, c.orgId);
          const voice = await getVoiceSettings(tx, c.orgId);
          const number = call.phoneNumberId
            ? await tx.phoneNumber.findUnique({ where: { id: call.phoneNumberId } })
            : null;
          const hours = (number?.workingHours as WorkingHours | null) ?? companyHours(settings);
          const now = new Date();
          const contact = call.contactId
            ? await tx.contact.findUnique({ where: { id: call.contactId } })
            : null;
          const teamIds = contact?.ownerUserId
            ? (
                await tx.teamMember.findMany({
                  where: { userId: contact.ownerUserId },
                  select: { teamId: true },
                })
              ).map((t) => t.teamId)
            : [];
          const list = realTargets(
            z.array(transferTargetSchema).catch([]).parse(voice.transferList),
          );
          const open = withinHours(hours, now);
          const prompts = voicePrompts();
          const before = (call.handover ?? {}) as Record<string, unknown>;
          // v26+: one try per call; a second request while it rings or after it failed is not
          // dialled (owner, 25 Dec: two transfers ran at once and "no one could pick up" twice).
          const tried =
            prompts.honestHandover &&
            (before.result === "DIALLING" || FAILED_TRANSFER.has(String(before.result)));
          if (tried) {
            await appendCallTurn(tx, call, {
              speaker: "SYSTEM",
              text: `Transfer requested again (${req.body.reason}); not dialled, one try per call.`,
            });
            return {
              target: null,
              outsideHours: false,
              whisper: "",
              callingNumber: null,
              say: null,
            };
          }
          const target = open
            ? pickTransferTarget(list, {
                at: now,
                locale: req.body.locale,
                companyHours: hours,
                teamIds,
              })
            : null;
          const outbound = await tx.phoneNumber.findFirst({
            where: { purpose: "OUTBOUND_SERVICE", status: "ACTIVE" },
          });
          await tx.call.update({
            where: { id: call.id },
            data: {
              handover: {
                reason: req.body.reason,
                target: target?.name ?? null,
                result: target ? "DIALLING" : open ? "NO_ONE_AVAILABLE" : "OUTSIDE_HOURS",
              },
            },
          });
          await appendCallTurn(tx, call, {
            speaker: "SYSTEM",
            text: target
              ? `Transfer requested (${req.body.reason}); calling ${target.name}.`
              : `Transfer requested (${req.body.reason}); ${open ? "nobody on the transfer list is available" : "outside working hours"}.`,
          });
          return {
            target: target ? { name: target.name, phone: target.phone } : null,
            outsideHours: !open,
            whisper: whisperSummary({
              contactName: contact?.name ?? null,
              locale: req.body.locale,
              reason: req.body.reason,
              needs: req.body.needs,
            }),
            callingNumber: outbound?.e164 ?? call.toNumber,
            say:
              prompts.honestHandover && target
                ? transferLine(prompts, "transferringTo", req.body.locale, call, target.name)
                : null,
          };
        });
      },
    );

    app.post(
      "/internal/voice/calls/:callId/transfer/result",
      {
        schema: {
          tags,
          summary: "Voice agent: the transfer was answered (call handed over) or not",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            answered: z.boolean(),
            /** Busy or declined (BUSY), rang out (NO_ANSWER) or refused by the line (LINE_ERROR). */
            failure: z.enum(["BUSY", "NO_ANSWER", "LINE_ERROR"]).default("NO_ANSWER"),
            locale: z.string().max(10).default("en"),
          }),
          response: {
            200: z.object({
              ok: z.literal(true),
              /** v26+: the line to say after a failed transfer, naming the person. */
              say: z.string().nullable(),
            }),
          },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        return db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          const h = (call.handover ?? {}) as Record<string, unknown>;
          const who = typeof h.target === "string" && h.target ? h.target : null;
          await tx.call.update({
            where: { id: call.id },
            data: {
              handover: { ...h, result: req.body.answered ? "CONNECTED" : req.body.failure },
              outcome: req.body.answered ? "TRANSFERRED" : call.outcome,
            },
          });
          await appendCallTurn(tx, call, {
            speaker: "SYSTEM",
            text: req.body.answered
              ? "The team member answered; the caller was connected."
              : req.body.failure === "LINE_ERROR"
                ? `The transfer${who ? ` to ${who}` : ""} did not go through (the line refused the call).`
                : req.body.failure === "BUSY"
                  ? `${who ?? "The team member"}'s phone was busy (on another call or declined).`
                  : "Nobody answered the transfer within 25 seconds.",
          });
          if (req.body.answered && call.advisorSessionId) {
            await tx.advisorSession.update({
              where: { id: call.advisorSessionId },
              data: {
                status: "HUMAN",
                handoverReason: String(h.reason ?? "CUSTOMER_ASKED"),
                handedOverAt: new Date(),
              },
            });
          }
          const prompts = voicePrompts();
          return {
            ok: true as const,
            say:
              !req.body.answered && prompts.honestHandover && who
                ? transferLine(
                    prompts,
                    req.body.failure === "BUSY"
                      ? "transferBusyTo"
                      : req.body.failure === "NO_ANSWER"
                        ? "transferNoAnswerTo"
                        : "transferFailedTo",
                    req.body.locale,
                    call,
                    who,
                  )
                : null,
          };
        });
      },
    );

    app.post(
      "/internal/voice/calls/:callId/callback",
      {
        schema: {
          tags,
          summary:
            "Voice agent: the caller wants a call back (task and alert for the contact's owner)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            preferredTime: z.string().trim().max(200).nullable().default(null),
            reason: z.string().max(60).default("CALLBACK"),
          }),
          response: { 200: z.object({ ok: z.literal(true), declined: z.boolean() }) },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const declined = declinesCallback(req.body.preferredTime);
        // Only words that name a time or a day are kept as the time; anything else (the caller
        // still answering the last question) leaves it for the team to ask.
        const preferredTime = mentionsCallTime(req.body.preferredTime)
          ? req.body.preferredTime
          : null;
        await db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          if (declined) {
            // "No, I don't need": nothing is promised and nobody is asked to call.
            await appendCallTurn(tx, call, {
              speaker: "SYSTEM",
              text: "The caller declined a call back.",
            });
            return;
          }
          await appendCallTurn(tx, call, {
            speaker: "SYSTEM",
            text: `Callback requested${preferredTime ? ` (preferred time: ${redactForTranscript(preferredTime).text})` : " (no time given)"}.`,
          });
          await tx.call.update({ where: { id: call.id }, data: { outcome: "CALLBACK_REQUESTED" } });
          if (call.testMode) return;
          await createCallbackTask(tx, call, req.body.reason, preferredTime);
        });
        return { ok: true as const, declined };
      },
    );

    app.post(
      "/internal/voice/calls/:callId/events",
      {
        schema: {
          tags,
          summary: "Voice agent: something happened on the call (failures, silence, keypad 0)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            kind: z.enum([
              "STT_FAILED",
              "TTS_FAILED",
              "MODEL_TIMEOUT",
              "MODEL_FAILED",
              "SILENCE_PROMPT",
              "SILENCE_END",
              "MAX_LENGTH_WARNING",
              "MAX_LENGTH_END",
              "KEYPAD_0",
              "SENSITIVE_INTERRUPTED",
              "NOT_HEARD",
              "CALLER_HUNG_UP",
              "ADVISOR_ENDED",
            ]),
          }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const kind = req.body.kind;
        await db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          await appendCallTurn(tx, call, {
            speaker: "SYSTEM",
            text: VOICE_EVENT_TEXT[kind] ?? kind,
          });
          if ((kind === "STT_FAILED" || kind === "TTS_FAILED") && !call.testMode) {
            await createCallbackTask(tx, call, kind, null);
            await tx.call.update({
              where: { id: call.id },
              data: { failureReason: kind, outcome: "CALLBACK_REQUESTED" },
            });
          }
        });
        return { ok: true as const };
      },
    );

    async function createCallbackTask(
      tx: TenantTx,
      call: Call,
      reason: string,
      preferredTime: string | null,
    ) {
      const contact = call.contactId
        ? await tx.contact.findUnique({ where: { id: call.contactId } })
        : null;
      let owner = contact?.ownerUserId ?? null;
      if (owner) {
        const active = await tx.membership.findFirst({
          where: { userId: owner, status: "ACTIVE" },
        });
        if (!active) owner = null;
      }
      owner ??= await pickAssignee(tx, { locale: contact?.preferredLocale ?? null });
      if (!owner) return;
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
        new Date(),
      );
      const title = `Call back ${contact?.name ?? call.fromNumber ?? "caller"} (AI call: ${reason.replace(/_/g, " ").toLowerCase()})${preferredTime ? ` - preferred: ${redactForTranscript(preferredTime).text.slice(0, 80)}` : ""}`;
      const existing = await tx.crmTask.findFirst({
        where: { contactId: call.contactId, title, status: "OPEN" },
      });
      if (!existing) {
        await tx.crmTask.create({
          data: {
            organizationId: call.organizationId,
            title: title.slice(0, 200),
            contactId: call.contactId,
            ownerUserId: owner,
            dueDate: new Date(`${today}T00:00:00Z`),
            priority: "HIGH",
          },
        });
      }
      const user = await tx.user.findUnique({ where: { id: owner } });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: call.organizationId } });
      await notifyUser(tx, {
        organizationId: call.organizationId,
        userId: owner,
        kind: "CUSTOMER_MESSAGE",
        title: user?.locale === "hi" ? "AI कॉल: कॉल बैक का अनुरोध" : "AI call: callback requested",
        body: title,
        link: `/voice/calls/${call.id}`,
        dedupeKey: `voice-callback:${call.id}`,
        locale: user?.locale ?? "en",
        companyName: org.name,
      });
    }

    /**
     * Silences, slow replies, failures and misheard lines, found from the stored turns
     * (packages/agent/src/voice/flags.ts), saved as review tags with no reviewer (ADR 0085).
     * Running it again replaces them, never doubles them; tags people added are never touched.
     */
    async function saveCallFlags(tx: TenantTx, call: Call, endedAt: Date) {
      const turns = await tx.callTurn.findMany({
        where: { callId: call.id },
        orderBy: { seq: "asc" },
        select: {
          seq: true,
          speaker: true,
          text: true,
          atMs: true,
          totalMs: true,
          hearingWords: true,
          hearingEdits: true,
        },
      });
      const since = (at: Date | null) => (at ? at.getTime() - call.startedAt.getTime() : null);
      const flags = detectCallFlags({
        turns,
        answeredMs: since(call.answeredAt),
        endedMs: since(call.endedAt ?? endedAt),
      });
      await tx.callReviewTag.deleteMany({
        where: { callId: call.id, reviewerUserId: null, tag: { in: [...AUTO_FLAGS] } },
      });
      if (flags.length) {
        await tx.callReviewTag.createMany({
          data: flags.map((f) => ({
            organizationId: call.organizationId,
            callId: call.id,
            turnSeq: f.turnSeq,
            tag: f.tag,
            notes: f.notes,
            voiceProfileId: call.voiceProfileId ?? null,
          })),
        });
      }
    }

    app.post(
      "/internal/voice/calls/:callId/hearing",
      {
        schema: {
          tags,
          summary:
            "Voice agent: how well a caller line was heard (ADR 0086): word counts only, never words",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            seq: z.number().int().min(1),
            words: z.number().int().min(0).max(5000),
            edits: z.number().int().min(0).max(5000),
          }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        await db.withContext(sys(c.orgId), async (tx) => {
          // A token for another company's call is refused, like every gateway route.
          const call = await liveCall(tx, c.callId);
          // Only the caller's own lines of this call; a wrong number changes nothing.
          await tx.callTurn.updateMany({
            where: { callId: c.callId, seq: req.body.seq, speaker: "CALLER" },
            data: { hearingWords: req.body.words, hearingEdits: req.body.edits },
          });
          // The last line is often measured after the call ended: flag it then.
          if (call.endedAt) await saveCallFlags(tx, call, call.endedAt);
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/internal/voice/calls/:callId/recording",
      {
        bodyLimit: 64 * 1024 * 1024,
        schema: {
          tags,
          summary: "Voice agent: the call recording (WAV); stored encrypted with the company key",
          params: z.object({ callId: z.uuid() }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (body.length < 44 || body.subarray(0, 4).toString("ascii") !== "RIFF") {
          throw new AppError(ErrorCode.VALIDATION_FAILED);
        }
        await db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          // Never stored when the caller objected, recording was off, or this was a test call.
          if (call.recordingState === "OBJECTED" || call.testMode) return;
          const voice = await getVoiceSettings(tx, c.orgId);
          if (!voice.recordingEnabled) return;
          const sealed = await ctx.encryption.encrypt(tx, c.orgId, body.toString("base64"));
          const key = `organizations/${c.orgId}/calls/${call.id}/recording.wav.sealed`;
          await ctx.storage.putObject(key, Buffer.from(sealed, "utf8"), "application/octet-stream");
          await tx.call.update({
            where: { id: call.id },
            data: {
              recordingKey: key,
              recordingState: "STORED",
              recordingDeleteAt: new Date(Date.now() + voice.recordingRetentionDays * 86_400_000),
            },
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/internal/voice/calls/:callId/end",
      {
        schema: {
          tags,
          summary: "Voice agent: the call ended (after-call work follows in the worker)",
          params: z.object({ callId: z.uuid() }),
          body: z.object({
            status: z
              .enum(["COMPLETED", "NO_ANSWER", "BUSY", "FAILED", "TRANSFERRED"])
              .default("COMPLETED"),
            reason: z.string().max(60).nullable().default(null),
            usage: z
              .object({
                sttSeconds: z.number().min(0).max(36_000).default(0),
                ttsCharacters: z.number().int().min(0).max(1_000_000).default(0),
                speechProvider: z.enum(["sarvam", "fake"]).default("fake"),
              })
              .default({ sttSeconds: 0, ttsCharacters: 0, speechProvider: "fake" }),
          }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const c = callAuth(req, req.params.callId);
        const u = req.body.usage;
        await db.withContext(sys(c.orgId), async (tx) => {
          const call = await liveCall(tx, c.callId);
          if (u.speechProvider === "sarvam") {
            // Estimates from Sarvam's list prices (re-check docs/setup/sarvam.md): speech-to-text
            // about ₹30 per hour, text-to-speech about ₹15 per 10,000 characters.
            await tx.call.update({
              where: { id: call.id },
              data: {
                sttMinor: BigInt(Math.ceil((u.sttSeconds / 3600) * 3000)),
                ttsMinor: BigInt(Math.ceil((u.ttsCharacters / 10_000) * 1500)),
              },
            });
          }
          const turns = await tx.callTurn.findMany({
            where: { callId: call.id },
            orderBy: { seq: "asc" },
            select: {
              seq: true,
              speaker: true,
              text: true,
              locale: true,
              grounding: true,
              totalMs: true,
              atMs: true,
              hearingWords: true,
              hearingEdits: true,
            },
          });
          const latencies = turns
            .map((t) => t.totalMs)
            .filter((n): n is number => typeof n === "number" && n >= 0)
            .sort((a, b) => a - b);
          const pct = (p: number) =>
            latencies.length
              ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))]!
              : null;
          const briefingJson = (call.briefing ?? {}) as {
            contact?: { preferredLocale?: string };
            doNotAskAgain?: string[];
          };
          const quality = scoreCallQuality({
            direction: call.direction,
            durationSeconds: call.durationSeconds,
            preferredLocale: briefingJson.contact?.preferredLocale ?? call.languages[0] ?? "en",
            languagesUsed: call.languages,
            nextStep: call.nextStep,
            outcome: call.outcome,
            turns,
            doNotAskAgain: briefingJson.doNotAskAgain ?? [],
          });
          await tx.call.update({
            where: { id: call.id },
            data: {
              latencyP50Ms: pct(0.5),
              latencyP95Ms: pct(0.95),
              qualityScore: quality.score,
              qualityBreakdown: quality.breakdown as unknown as Prisma.InputJsonValue,
              coachingNotes: quality.coachingNotes,
              needsCoaching: quality.needsCoaching,
            },
          });
          await saveCallFlags(tx, call, new Date());
          await endCall(tx, call.id, req.body.status, {
            failureReason: req.body.reason,
            actor: SYSTEM_ACTOR,
          });
        });
        await ctx.voiceRooms.closeRoom(`call-${c.callId}`).catch(() => undefined);
        return { ok: true as const };
      },
    );

    app.post(
      "/internal/voice/fake-model",
      {
        schema: {
          tags,
          summary:
            "Tests and local use: the FAKE advisor model for the voice agent (refused with a real model)",
          body: z.object({
            system: z.string(),
            messages: z.array(z.record(z.string(), z.unknown())),
            tools: z.array(z.record(z.string(), z.unknown())),
          }),
          response: {
            200: z.object({
              content: z.array(z.record(z.string(), z.unknown())),
              model: z.string(),
            }),
          },
        },
      },
      async (req) => {
        service(req);
        if (!ctx.advisor.model.name.startsWith("fake") || env.NODE_ENV === "production") {
          throw new AppError(ErrorCode.NOT_FOUND);
        }
        const response = await ctx.advisor.model.generate({
          system: req.body.system,
          messages: req.body.messages as unknown as ChatMessage[],
          tools: req.body.tools as never,
        });
        return {
          content: response.content as unknown as Record<string, unknown>[],
          model: response.model,
        };
      },
    );
  };

/** Tools whose results can answer a question about a home. */
const PROPERTY_TOOLS = new Set([
  "search_properties",
  "get_project_details",
  "get_price_quote",
  "search_knowledge",
  "get_my_booking_summary",
  "get_my_document_answer",
  "get_next_payment",
]);

/** "4.5 crore" or "70 lakh to 80 lakh": a waiting budget in words for the model. */
function budgetWords(b: PendingBudget): string {
  return [b.budgetMinRupees, b.budgetMaxRupees]
    .filter((v): v is number => v !== undefined)
    .map((v) => formatIndianWords(money(BigInt(Math.round(v)) * 100n)).replace("₹", ""))
    .join(" to ");
}

/**
 * The part of an update_requirements call that may be saved now: only what the caller said
 * (guardFacts), with a budget set aside on the call until they have heard it back.
 */
async function keepWhatWasSaid(
  tx: TenantTx,
  callId: string,
  raw: Record<string, unknown>,
  locale: string,
): Promise<{ input: Record<string, unknown>; note: string | null }> {
  const lines = await tx.callTurn.findMany({
    where: { callId },
    orderBy: { seq: "asc" },
    select: { speaker: true, text: true },
  });
  const guarded = guardFacts(raw as Parameters<typeof guardFacts>[0], lines, locale);
  const input: Record<string, unknown> = { ...guarded.input };
  const notes: string[] = [];
  if (guarded.dropped.length) {
    notes.push(
      `Not saved, the caller did not say it: ${guarded.dropped.join(", ")}. Do not speak as if they had.`,
    );
  }
  const pending: PendingBudget = {};
  for (const f of ["budgetMinRupees", "budgetMaxRupees"] as const) {
    if (typeof input[f] === "number") pending[f] = input[f];
    delete input[f];
  }
  if (Object.keys(pending).length) {
    // The latest briefing, with the row locked: a turn may be writing it too.
    await tx.$queryRaw`SELECT id FROM calls WHERE id = ${callId}::uuid FOR UPDATE`;
    const call = await tx.call.findUniqueOrThrow({ where: { id: callId } });
    await tx.call.update({
      where: { id: callId },
      data: {
        briefing: {
          ...((call.briefing ?? {}) as Record<string, unknown>),
          pendingBudget: pending,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    notes.push(
      `Budget noted (${budgetWords(pending)}). It is saved once they have heard it back: say it in your reply.`,
    );
  }
  return { input, note: notes.join(" ") || null };
}

/** The project's name, only on the turn the caller asks which project (owner, 13 Dec). */
function whichProjectNote(text: string, briefing: unknown): string {
  if (!askedWhichProject(text)) return "";
  const known = (briefing as { knownRequirements?: Array<{ projectName?: unknown }> } | null)
    ?.knownRequirements;
  const name = known?.find((r) => typeof r.projectName === "string")?.projectName;
  return typeof name === "string"
    ? `They asked which project: their enquiry was for ${name.slice(0, 80)}. Say only its name (its price, size, location or possession: the team will share those), then your next question.`
    : "They asked which project: the briefing knows none. Say they had enquired about a property and you're calling to understand what they're looking for.";
}

/** "Would you like to talk in X?" asked and not yet answered (prompt v20). */
type LanguageOffer = { to: Locale; from: Locale };

/** Kept here for the opening tests; it lives next to the call instructions (ADR 0089). */
export { spokenCompanyName };

/** Drops a final question sentence ("How can I help you today?"). */
export function withoutLastQuestion(text: string): string {
  const cut = text.replace(/\s*[^.!?।]*\?\s*$/u, "").trim();
  return cut || text;
}

/**
 * What a returning caller was looking for, in words for the opening line ("a 2 BHK in Baner",
 * "Baner में 2 BHK"). Only English and Hindi have this line; other languages, or nothing to
 * say, give null (the normal opening is used).
 */
export function spokenLookingFor(
  req: { bhk?: string; localities?: string[] },
  locale: string,
): string | null {
  const place = (req.localities ?? [])
    .slice(0, 2)
    .map((l) => safeSetting(l, 40))
    .filter(Boolean);
  const size = req.bhk ? `${safeSetting(req.bhk, 10)} BHK` : "";
  if (!size && !place.length) return null;
  if (locale === "hi") {
    const where = place.length ? `${place.join(" या ")} में ` : "";
    return `${where}${size || "घर"}`;
  }
  if (locale !== "en") return null;
  const what = size ? `a ${size}` : "a home";
  return place.length ? `${what} in ${place.join(" or ")}` : what;
}

/**
 * The language a call opens in: English, unless a person set the contact's language in the CRM
 * (owner, 10 Dec: calls opened in Hindi from the company default or a guessed language; the
 * caller switches the call by speaking another language, chooseCallLocale).
 */
export function openingLocale(
  contact: { preferredLocale: string | null; preferredLocaleSource: string } | null,
): Locale {
  return contact?.preferredLocaleSource === "USER" &&
    contact.preferredLocale &&
    isSupportedLocale(contact.preferredLocale)
    ? contact.preferredLocale
    : "en";
}

/** "English", "Hindi"... for the per-turn reply language line. */
export function languageName(locale: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

/** Transfer targets that are real people: seed entries marked "(demo)" never take a call. */
export function realTargets<T extends { name: string }>(list: T[]): T[] {
  return list.filter((t) => !/\(demo\)\s*$/i.test(t.name));
}

/** v26+: a transfer line naming the person, in the call's voice (male or female forms). */
function transferLine(
  prompts: ReturnType<typeof loadVoicePrompts>,
  key: "transferringTo" | "transferBusyTo" | "transferNoAnswerTo" | "transferFailedTo",
  locale: string,
  call: { briefing: Prisma.JsonValue },
  target: string,
): string | null {
  const speaker = (call.briefing as { speaker?: { gender?: "MALE" | "FEMALE" } } | null)?.speaker;
  const line = voicePhrase(prompts, key, locale, { target: safeSetting(target, 40) });
  return line ? forSpeaker(line, locale, speaker?.gender ?? "FEMALE") : null;
}

/** v26+: names of the real people on the transfer list working now (ADR 0098). */
export function liveTeamNames(
  list: z.infer<typeof transferTargetSchema>[],
  hours: WorkingHours,
  at: Date,
): string[] {
  return realTargets(list)
    .filter((t) => withinHours(t.hours ?? hours, at))
    .map((t) => t.name);
}

/** A transfer that rang and failed: one try per call (ADR 0098). */
const FAILED_TRANSFER = new Set(["BUSY", "NO_ANSWER", "LINE_ERROR"]);

/**
 * v26+: the note for the caller's first words after a failed transfer, once. The caller heard
 * "Sorry, I couldn't get through to <name>. Shall I ask them to call you back?"; what they say
 * next is the model's to understand, never a fixed callback step (owner, 25 Dec call).
 */
export async function afterTransferNote(
  tx: TenantTx,
  call: { id: string; handover: Prisma.JsonValue },
): Promise<string> {
  const h = (call.handover ?? {}) as Record<string, unknown>;
  const name = typeof h.target === "string" && h.target ? h.target.slice(0, 40) : "the team";
  if (h.result === "DIALLING") {
    // A person waits with the caller while the phone rings (owner, 25 Dec 12:00 call).
    return `Right now ${name}'s phone is ringing for this caller; they were asked to stay on the line. Keep them company in a few words: answer what they say, never start another transfer, never say goodbye. Anything they ask for that you can't do yourself (a pickup, a visit): say you'll note it for ${name}.`;
  }
  if (!FAILED_TRANSFER.has(String(h.result)) || h.noted === true) return "";
  await tx.call.update({
    where: { id: call.id },
    data: { handover: { ...h, noted: true } as Prisma.InputJsonValue },
  });
  const why =
    h.result === "BUSY"
      ? "their phone was busy"
      : h.result === "NO_ANSWER"
        ? "nobody picked up"
        : "the line did not connect";
  return `You just tried to connect them to ${name} and it did not go through (${why}); they were told and asked what time suits for ${name}'s call back. Put everything they asked for in this call (a pickup, a site visit, a question) in the schedule_callback note and tell them it's noted. Answer what they say now: a yes or a time means a call back (ask the hour if they gave none, then book schedule_callback). If they asked for someone specific in this call (the founder, a name), or say they don't want the team, offer to pass their request on to that person by name (never promise they will call), and ask when they are free; book it with that person in the note. Never connect again in this call, and never end the call just because they don't want the team.`;
}

/** Whether a real person on the transfer list is working now (otherwise no "connecting you"). */
export function teamAvailableNow(
  list: z.infer<typeof transferTargetSchema>[],
  hours: WorkingHours,
  at: Date,
): boolean {
  return withinHours(hours, at) && realTargets(list).some((t) => withinHours(t.hours ?? hours, at));
}

/** Carries a draft turn's answer out of its transaction, which is then rolled back. */
class DraftRollback extends Error {
  constructor(readonly result: unknown) {
    super("draft turn: rolled back");
  }
}
