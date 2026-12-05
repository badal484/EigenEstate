/**
 * Demo voice setup (local only): voice settings (voices, a pronunciation list, a transfer
 * list), a TEST incoming number and a TEST service number (provider FAKE, in the fictional
 * +91 90000 xxxxx range), and two finished example calls with transcripts, tools, speed and
 * cost, so the calls screens have something to show. Nothing here dials or reaches a provider.
 * The example calls are marked as already processed by the after-call job (no events emitted),
 * so seeding never sends anything. Safe to run again: skips a company that has voice settings.
 */
import { DEFAULT_VOICES, type Locale } from "@eigen/shared";
import type { Db } from "../src/client.ts";

interface DemoCompany {
  id: string;
  slug: string;
  owner: { id: string };
}

interface Line {
  speaker: "CALLER" | "AGENT" | "SYSTEM";
  text: string;
  locale: Locale | null;
  atMs: number;
  metrics?: [stt: number, llm: number, grounding: number, tts: number, total: number];
  grounding?: "PASSED" | "PASSED_ON_RETRY" | "NOT_NEEDED";
}

const LAKH = 1_00_000n * 100n;
const MINUTE = 60_000;

/** The fictional numbers used by seed-crm for its contacts (index 5 = Ankit Verma, Hindi). */
const contactPhone = (index: number, person: number) =>
  `+9190000${String(index * 100 + person + 10).padStart(5, "0")}`;

export async function seedVoice(db: Db, company: DemoCompany, index: number): Promise<string> {
  const orgId = company.id;
  const isBrokerage = index === 0;
  const project = isBrokerage ? "Riverside Greens (Demo)" : "Gomti Vihar Residency (Demo)";
  const locality = isBrokerage ? "Baner" : "Gomti Nagar";
  return db.withOrg(orgId, async (tx) => {
    if (await tx.voiceSettings.findFirst()) return "exists";

    await tx.voiceSettings.create({
      data: {
        organizationId: orgId,
        voices: { en: DEFAULT_VOICES.en!, hi: DEFAULT_VOICES.hi!, mr: DEFAULT_VOICES.mr! },
        pronunciations: isBrokerage
          ? [
              { term: "Riverside Greens", say: "River-side Greens" },
              { term: "Baner", say: "Baa-ner" },
              { term: "RERA", say: "Rera" },
            ]
          : [
              { term: "Gomti Vihar", say: "Gom-ti Vi-haar" },
              { term: "RERA", say: "Rera" },
            ],
        transferList: [
          {
            name: "Sales desk (demo)",
            phone: `+9190000${String(99000 + index * 10 + 9)}`,
            userId: company.owner.id,
            teamId: null,
            locales: ["en", "hi"],
            hours: null,
          },
        ],
      },
    });

    const inbound = await tx.phoneNumber.create({
      data: {
        organizationId: orgId,
        e164: `+9190000${String(98000 + index * 10 + 1)}`,
        label: "Advisor line (test number)",
        purpose: "INBOUND_ADVISOR",
        series: "MOBILE",
        provider: "FAKE",
      },
    });
    await tx.phoneNumber.create({
      data: {
        organizationId: orgId,
        e164: `+9190000${String(98000 + index * 10 + 2)}`,
        label: "Callbacks (test number)",
        purpose: "OUTBOUND_SERVICE",
        series: "MOBILE",
        provider: "FAKE",
        // A real number must first be declared to the telecom provider for AI calls.
        a2pDeclaredAt: new Date(),
      },
    });

    const ankit = await tx.contact.findFirst({ where: { name: "Ankit Verma" } });
    const now = Date.now();

    // 1) A Hindi caller who knows the contact list: requirements noted, details given.
    await addCall(tx, {
      orgId,
      phoneNumberId: inbound.id,
      fromNumber: contactPhone(index, 5),
      toNumber: inbound.e164,
      contactId: ankit?.id ?? null,
      startedAt: new Date(now - 2 * 24 * 60 * MINUTE),
      durationSeconds: 148,
      languages: ["hi"],
      outcome: "QUALIFIED",
      summary: `The caller wants a 2 BHK in ${locality} up to ₹75 lakh and asked about ${project}. The advisor shared the starting price from the price list and noted the requirements.`,
      nextStep: "Offer a site visit this weekend.",
      cost: { telephony: 148n * 50n, stt: 300n, tts: 420n, model: 610n },
      tools: [
        { name: "search_properties", ms: 640 },
        { name: "update_requirements", ms: 210 },
      ],
      lines: [
        {
          speaker: "AGENT",
          text: `नमस्ते! ${project} की ओर से AI सहायक बोल रही हूँ। यह कॉल रिकॉर्ड हो सकती है।`,
          locale: "hi",
          atMs: 400,
          grounding: "NOT_NEEDED",
        },
        {
          speaker: "CALLER",
          text: `मुझे ${locality} में 75 लाख तक 2BHK चाहिए।`,
          locale: "hi",
          atMs: 6_200,
        },
        {
          speaker: "AGENT",
          text: "एक पल, देख रही हूँ।",
          locale: "hi",
          atMs: 7_300,
          grounding: "NOT_NEEDED",
        },
        {
          speaker: "AGENT",
          text: `${project} में 2BHK उपलब्ध हैं; प्राइस लिस्ट के अनुसार शुरुआती कीमत लगभग 62 लाख रुपये है।`,
          locale: "hi",
          atMs: 8_900,
          metrics: [180, 520, 140, 260, 1_210],
          grounding: "PASSED",
        },
        { speaker: "CALLER", text: "ठीक है, पज़ेशन कब है?", locale: "hi", atMs: 15_400 },
        {
          speaker: "AGENT",
          text: "पज़ेशन की तारीख 30 जून 2028 है। क्या मैं आपके लिए साइट विज़िट रखूँ?",
          locale: "hi",
          atMs: 16_700,
          metrics: [170, 480, 120, 240, 1_090],
          grounding: "PASSED",
        },
        {
          speaker: "CALLER",
          text: "अभी नहीं, मैं परिवार से बात करके बताऊँगा।",
          locale: "hi",
          atMs: 24_000,
        },
        {
          speaker: "AGENT",
          text: "ज़रूर। आपकी ज़रूरतें नोट कर ली हैं। धन्यवाद!",
          locale: "hi",
          atMs: 25_300,
          metrics: [160, 450, 110, 230, 1_020],
          grounding: "PASSED",
        },
      ],
      priceHint: 62n * LAKH,
    });

    // 2) An unknown English caller who wants a person outside working hours: callback taken.
    await addCall(tx, {
      orgId,
      phoneNumberId: inbound.id,
      fromNumber: `+9190000${String(97000 + index * 10 + 3)}`,
      toNumber: inbound.e164,
      contactId: null,
      startedAt: new Date(now - 1 * 24 * 60 * MINUTE),
      durationSeconds: 71,
      languages: ["en"],
      outcome: "CALLBACK_REQUESTED",
      summary:
        "The caller asked to speak to a person. It was outside working hours, so the advisor took a callback request for tomorrow morning.",
      nextStep: "Call back tomorrow after 10:00.",
      cost: { telephony: 71n * 50n, stt: 150n, tts: 200n, model: 280n },
      tools: [{ name: "handoff_to_human", ms: 180 }],
      handover: { reason: "CUSTOMER_ASKED", target: null, result: "OUTSIDE_HOURS" },
      lines: [
        {
          speaker: "AGENT",
          text: `Hello! This is the AI assistant for ${project}. This call may be recorded.`,
          locale: "en",
          atMs: 400,
          grounding: "NOT_NEEDED",
        },
        {
          speaker: "CALLER",
          text: "Can I talk to someone from sales?",
          locale: "en",
          atMs: 5_100,
        },
        {
          speaker: "AGENT",
          text: "Our team is not available right now. Shall I ask them to call you back tomorrow morning?",
          locale: "en",
          atMs: 6_400,
          metrics: [150, 430, 100, 220, 980],
          grounding: "PASSED",
        },
        { speaker: "CALLER", text: "Yes, after ten please.", locale: "en", atMs: 11_900 },
        {
          speaker: "AGENT",
          text: "Done. Someone from the team will call you tomorrow after 10 AM. Thank you!",
          locale: "en",
          atMs: 13_100,
          metrics: [140, 410, 90, 210, 930],
          grounding: "PASSED",
        },
      ],
    });

    return "voice settings, 2 test numbers, 2 example calls";
  });
}

type Tx = Parameters<Parameters<Db["withOrg"]>[1]>[0];

async function addCall(
  tx: Tx,
  c: {
    orgId: string;
    phoneNumberId: string;
    fromNumber: string;
    toNumber: string;
    contactId: string | null;
    startedAt: Date;
    durationSeconds: number;
    languages: string[];
    outcome: "QUALIFIED" | "CALLBACK_REQUESTED";
    summary: string;
    nextStep: string;
    cost: { telephony: bigint; stt: bigint; tts: bigint; model: bigint };
    tools: Array<{ name: string; ms: number }>;
    handover?: { reason: string; target: string | null; result: string };
    lines: Line[];
    priceHint?: bigint;
  },
) {
  const endedAt = new Date(c.startedAt.getTime() + c.durationSeconds * 1000);
  const call = await tx.call.create({
    data: {
      organizationId: c.orgId,
      direction: "INBOUND",
      mode: "PHONE",
      status: "COMPLETED",
      fromNumber: c.fromNumber,
      toNumber: c.toNumber,
      phoneNumberId: c.phoneNumberId,
      contactId: c.contactId,
      roomName: `demo-${crypto.randomUUID()}`,
      startedAt: c.startedAt,
      answeredAt: c.startedAt,
      endedAt,
      durationSeconds: c.durationSeconds,
      languages: c.languages,
      // No audio is stored for example calls.
      recordingState: "OFF",
      outcome: c.outcome,
      summary: c.summary,
      nextStep: c.nextStep,
      handover: c.handover ?? undefined,
      telephonyMinor: c.cost.telephony,
      sttMinor: c.cost.stt,
      ttsMinor: c.cost.tts,
      modelMinor: c.cost.model,
      afterCallDoneAt: endedAt,
    },
  });
  for (const [seq, line] of c.lines.entries()) {
    await tx.callTurn.create({
      data: {
        organizationId: c.orgId,
        callId: call.id,
        seq,
        speaker: line.speaker,
        text: line.text,
        locale: line.locale,
        atMs: line.atMs,
        sttFinalMs: line.metrics?.[0] ?? null,
        llmFirstTokenMs: line.metrics?.[1] ?? null,
        groundingMs: line.metrics?.[2] ?? null,
        ttsFirstAudioMs: line.metrics?.[3] ?? null,
        totalMs: line.metrics?.[4] ?? null,
        grounding: line.grounding ?? null,
      },
    });
  }
  for (const tool of c.tools) {
    await tx.callToolUse.create({
      data: {
        organizationId: c.orgId,
        callId: call.id,
        name: tool.name,
        ok: true,
        durationMs: tool.ms,
        output: c.priceHint ? { fromMinor: c.priceHint.toString(), currency: "INR" } : {},
      },
    });
  }
}
