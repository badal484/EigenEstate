/**
 * Voice advisor API (Prompt 6): settings and numbers (series rules), Call with AI (canContact),
 * the voice gateway (service token + per-call token), webhooks (signature, stored once),
 * recordings, test calls in text mode and company isolation.
 */
import { randomUUID } from "node:crypto";
import { type ModelAdapter, type ModelRequest, runReplayCase, signToken } from "@eigen/agent";
import { clearEntitlementCache, endCall } from "@eigen/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createContact,
  createProject,
  crmCompany,
  expectStatus,
  fakePhone,
} from "./crm-helpers.ts";
import { api, errorCode, type IntApp, intApp, ownerQuery } from "./int-helpers.ts";
import { testEnv } from "./helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
const env = testEnv();
const SERVICE = { "x-advisor-service-token": env.ADVISOR_SERVICE_TOKEN };
const promo = () => `+911400${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;

beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());
afterEach(() => {
  vi.useRealTimers();
});

const internal = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({
    method: "POST",
    url: api(`/internal/voice${path}`),
    headers: { ...SERVICE, ...headers },
    payload: body as Record<string, unknown>,
  });

async function addNumber(
  company: { owner: { browser: typeof a.owner.browser } },
  body: Record<string, unknown>,
) {
  return company.owner.browser.post(api("/voice/numbers"), {
    provider: "FAKE",
    label: "Test line",
    ...body,
  });
}

/** An incoming call to company's number from `caller`; returns the start payload. */
async function inbound(dialled: string, caller: string | null = fakePhone()) {
  return internal("/calls/inbound", {
    roomName: `call-${randomUUID()}`,
    dialledNumber: dialled,
    callerNumber: caller,
    providerCallId: `plivo-${randomUUID()}`,
  });
}

describe("voice settings and phone numbers", () => {
  it("owners change settings; agents cannot; company B keeps its own", async () => {
    const s = expectStatus(await a.owner.browser.get(api("/voice/settings")), 200);
    expect(s.maxCallMinutes).toBe(15);
    expect(s.recordingRetentionDays).toBe(90);
    expect(s.usingFakeSpeech).toBe(true);
    const updated = expectStatus(
      await a.owner.browser.put(api("/voice/settings"), {
        ...s,
        maxCallMinutes: 10,
        pronunciations: [{ term: "Godrej Woods", say: "go-rej woods" }],
        transferList: [{ name: "Sales desk", phone: fakePhone(), locales: ["en", "hi"] }],
      }),
      200,
    );
    expect(updated.maxCallMinutes).toBe(10);
    expect(updated.pronunciations).toHaveLength(1);
    expect(errorCode(await a.agent1.browser.get(api("/voice/settings")))).toBe("FORBIDDEN");
    expect(
      expectStatus(await b.owner.browser.get(api("/voice/settings")), 200).maxCallMinutes,
    ).toBe(15);
  });

  it("a number's series must fit its purpose (140 for promotional calls)", async () => {
    expect(
      errorCode(
        await addNumber(a, {
          e164: fakePhone(),
          purpose: "OUTBOUND_PROMOTIONAL",
          series: "MOBILE",
        }),
      ),
    ).toBe("NUMBER_SERIES_MISMATCH");
    expect(
      errorCode(
        await addNumber(a, { e164: promo(), purpose: "OUTBOUND_SERVICE", series: "SERIES_140" }),
      ),
    ).toBe("NUMBER_SERIES_MISMATCH");
    const ok = expectStatus(
      await addNumber(a, { e164: promo(), purpose: "OUTBOUND_PROMOTIONAL", series: "SERIES_140" }),
      200,
    );
    expect(ok.series).toBe("SERIES_140");
    // The same number cannot be added twice, even by another company.
    expect(
      errorCode(
        await addNumber(b, {
          e164: ok.e164,
          purpose: "OUTBOUND_PROMOTIONAL",
          series: "SERIES_140",
        }),
      ),
    ).toBe("NUMBER_IN_USE");
    // Company B neither sees nor changes A's number.
    const listB = expectStatus(await b.owner.browser.get(api("/voice/numbers")), 200);
    expect(listB.items.map((n: { id: string }) => n.id)).not.toContain(ok.id);
    expect(errorCode(await b.owner.browser.delete(api(`/voice/numbers/${ok.id}`)))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("Call with AI", () => {
  it("is refused without consent or a fitting number; allowed otherwise", async () => {
    // A fixed weekday morning in India (calls are only allowed 09:00-21:00). A fresh company
    // is used so no other test's sign-in sees the moved clock.
    const t3 = await intApp({ env: { SESSION_IDLE_HOURS: "48" } });
    const ist = new Date(Date.now() + 5.5 * 3_600_000);
    const next11 =
      Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 11) - 5.5 * 3_600_000;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(next11 > Date.now() ? next11 : next11 + 86_400_000)); // 11:00 India time
    const c3 = await crmCompany(t3);
    const owner = c3.owner.browser;
    const c = await createContact(owner);
    const check = await owner.get(api(`/voice/contacts/${c.id}/can-call`));
    expect(expectStatus(check, 200)).toMatchObject({ allowed: false, reason: "NO_CONSENT" });
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "CALL_BLOCKED",
    );
    expectStatus(
      await owner.post(api(`/crm/contacts/${c.id}/consents`), {
        channel: "CALL",
        purpose: "SERVICE",
        status: "GRANTED",
        source: "form",
        evidence: "asked for a call back on the website",
      }),
      201,
    );
    // Consent given, but no service number yet.
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "NO_CALLING_NUMBER",
    );
    const service = expectStatus(
      await addNumber(c3, { e164: fakePhone(), purpose: "OUTBOUND_SERVICE", series: "MOBILE" }),
      200,
    );
    // Not yet declared to the telecom provider for automated calls (TCCCPR 2026): refused.
    expect(service.a2pDeclared).toBe(false);
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "A2P_NOT_DECLARED",
    );
    expectStatus(
      await owner.put(api(`/voice/numbers/${service.id}`), {
        e164: service.e164,
        label: service.label,
        purpose: "OUTBOUND_SERVICE",
        series: "MOBILE",
        provider: "FAKE",
        a2pDeclared: true,
      }),
      200,
    );
    // The voice advisor is off (the default): the AI would hang up at once, so nobody is rung.
    const off = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(off).toMatchObject({ allowed: false, reason: "VOICE_OFF" });
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "VOICE_ADVISOR_OFF",
    );
    await t3.db.withOrg(c3.orgId, (tx) =>
      tx.advisorSettings.upsert({
        where: { organizationId: c3.orgId },
        create: { organizationId: c3.orgId, voiceMode: "AI_REPLIES" },
        update: { voiceMode: "AI_REPLIES" },
      }),
    );
    const call = expectStatus(await owner.post(api("/voice/calls"), { contactId: c.id }), 200);
    // Only one AI call at a time per contact: never a dialling campaign. The check above the
    // button says so too, so it never shows "Allowed now" for a call that will be refused.
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "CALL_IN_PROGRESS",
    );
    const live = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(live).toMatchObject({ allowed: false, reason: "CALL_IN_PROGRESS" });
    const setCall = (data: { status: "FAILED" | "NO_ANSWER"; answeredAt: Date | null }) =>
      t3.db.withOrg(c3.orgId, (tx) =>
        tx.call.update({
          where: { id: call.callId },
          data: { ...data, createdAt: new Date(), endedAt: new Date() },
        }),
      );
    // A call that failed on our side before the person answered does not block a retry.
    await setCall({ status: "FAILED", answeredAt: null });
    const retry = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(retry.allowed).toBe(true);
    // A call that rang them waits 10 minutes, and the check says until when.
    await setCall({ status: "NO_ANSWER", answeredAt: null });
    const soon = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(soon).toMatchObject({ allowed: false, reason: "CALLED_RECENTLY" });
    expect(new Date(soon.retryAt).getTime()).toBe(Date.now() + 10 * 60_000);
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "CALLED_RECENTLY",
    );
    vi.setSystemTime(new Date(Date.now() + 11 * 60_000));
    const later = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(later.allowed).toBe(true);
    // On the real phone network a test (FAKE) number is never the caller ID: the provider would
    // drop the call before it rings. With no real number there is no calling number.
    t3.voiceRooms.dialsRealPhones = true;
    try {
      const real = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
      expect(real).toMatchObject({ allowed: false, reason: "NO_CALLING_NUMBER" });
      expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
        "NO_CALLING_NUMBER",
      );
    } finally {
      t3.voiceRooms.dialsRealPhones = false;
    }
    // The plan and balance are checked before the button too (the worker would not dial).
    await ownerQuery(
      "UPDATE billing_accounts SET status = 'SUSPENDED' WHERE organization_id = $1",
      [c3.orgId],
    );
    clearEntitlementCache(c3.orgId);
    const unpaid = expectStatus(await owner.get(api(`/voice/contacts/${c.id}/can-call`)), 200);
    expect(unpaid).toMatchObject({ allowed: false, reason: "BILLING_SUSPENDED" });
    expect(errorCode(await owner.post(api("/voice/calls"), { contactId: c.id }))).toBe(
      "CALL_NOT_IN_PLAN",
    );
    await ownerQuery("UPDATE billing_accounts SET status = 'ACTIVE' WHERE organization_id = $1", [
      c3.orgId,
    ]);
    clearEntitlementCache(c3.orgId);
    const events = await t3.db.withOrg(c3.orgId, (tx) =>
      tx.outboxEvent.findMany({ where: { type: "call.requested" } }),
    );
    expect(events.some((e) => (e.payload as { callId: string }).callId === call.callId)).toBe(true);
    // Promotional calls need a 140-series number and a DND check: refused here.
    const promoCheck = expectStatus(
      await owner.get(api(`/voice/contacts/${c.id}/can-call?purpose=MARKETING`)),
      200,
    );
    expect(promoCheck.allowed).toBe(false);
    // Another company cannot call this contact.
    const other = await crmCompany(t3);
    expect(
      errorCode(await other.owner.browser.post(api("/voice/calls"), { contactId: c.id })),
    ).toBe("NOT_FOUND");
    vi.useRealTimers();
    await t3.close();
  });
});

describe("voice gateway", () => {
  it("matches an incoming call by the dialled number; unknown numbers are rejected", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    expect(errorCode(await inbound(fakePhone()))).toBe("NOT_FOUND");
    expect(
      errorCode(
        await t.app.inject({
          method: "POST",
          url: api("/internal/voice/calls/inbound"),
          payload: { roomName: "x", dialledNumber: number.e164 },
        }),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");
    const start = expectStatus(await inbound(number.e164), 200);
    // The opening no longer announces the AI (ADR 0079); it still names the company.
    expect(start.opening).not.toMatch(/\bAI\b/);
    expect(start.opening).toContain("CRM Test Realty");
    expect(start.opening.toLowerCase()).toMatch(/record/);
    expect(start.tools.map((x: { name: string }) => x.name)).not.toContain("send_media");
    // A new caller became a contact (source CALL).
    const call = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );
    expect(call.contactId).toBeTruthy();
    expect(call.recordingState).toBe("RECORDING");
  });

  it("records without saying so when the company turns the notice off, and never denies it (ADR 0083)", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const before = expectStatus(await a.owner.browser.get(api("/voice/settings")), 200);
    expect(before.recordingNotice).toBe(true); // on by default
    expectStatus(
      await a.owner.browser.put(api("/voice/settings"), { ...before, recordingNotice: false }),
      200,
    );
    try {
      const start = expectStatus(await inbound(number.e164), 200);
      expect(start.opening.toLowerCase()).not.toMatch(/record/);
      expect(start.opening).toContain("CRM Test Realty");
      const call = await t.db.withOrg(a.orgId, (tx) =>
        tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
      );
      expect(call.recordingState).toBe("RECORDING"); // still recorded
      const asked = expectStatus(
        await internal(
          `/calls/${start.callId}/caller`,
          { text: "Is this call being recorded?" },
          { "x-call-token": start.callToken },
        ),
        200,
      );
      expect(asked.modelMessage).toContain("this call IS being recorded");
    } finally {
      expectStatus(await a.owner.browser.put(api("/voice/settings"), before), 200);
    }
  });

  it("keeps one person for the whole call: the opening voice also speaks Hindi", async () => {
    const before = expectStatus(await a.owner.browser.get(api("/voice/settings")), 200);
    expectStatus(
      await a.owner.browser.put(api("/voice/settings"), {
        ...before,
        voices: { ...before.voices, en: "shubh_enhi_companion", hi: "roopa_hi_conversational" },
      }),
      200,
    );
    try {
      const number = expectStatus(
        await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
        200,
      );
      const start = expectStatus(await inbound(number.e164), 200);
      expect(start.locale).toBe("en");
      expect(start.speech.voices.en).toBe("shubh_enhi_companion");
      // Not the saved woman's Hindi voice: the caller would hear a different person.
      expect(start.speech.voices.hi).toBe("shubh_enhi_companion");
      expect(start.speech.voices.mr).toBe("nilesh_mr_conversation");
    } finally {
      expectStatus(await a.owner.browser.put(api("/voice/settings"), before), 200);
    }
  });

  it("runs caller lines, tools and sentence checks; another company's token is refused", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    // Off (the default, ADR 0079): a call takes the requirement and never searches homes.
    const quiet = expectStatus(await inbound(number.e164), 200);
    expect(quiet.tools.map((x: { name: string }) => x.name)).not.toContain("search_properties");
    const refused = expectStatus(
      await internal(
        `/calls/${quiet.callId}/tools/search_properties`,
        { input: {}, locale: "en" },
        { "x-call-token": quiet.callToken },
      ),
      200,
    );
    expect(refused.ok).toBe(false);
    expect(refused.errorCode).toBe("NOT_ALLOWED");
    await t.db.withOrg(a.orgId, (tx) =>
      tx.voiceSettings.update({ where: { organizationId: a.orgId }, data: { propertyTalk: true } }),
    );
    const start = expectStatus(await inbound(number.e164), 200);
    const token = { "x-call-token": start.callToken };
    const said = expectStatus(
      await internal(
        `/calls/${start.callId}/caller`,
        { text: "Mujhe Baner mein 2 BHK chahiye, budget 90 lakh. Mera aadhaar 2345 6789 0123 hai" },
        token,
      ),
      200,
    );
    expect(said.action).toBe("RESPOND");
    expect(said.sayFirst.length).toBe(1); // asked not to share the number
    expect(said.modelMessage).not.toContain("2345 6789 0123");
    const search = expectStatus(
      await internal(
        `/calls/${start.callId}/tools/search_properties`,
        { input: {}, locale: "en" },
        token,
      ),
      200,
    );
    expect(search.ok).toBe(true);
    // A made-up price is blocked; the caller's own budget is fine.
    const bad = expectStatus(
      await internal(
        `/calls/${start.callId}/check`,
        { text: "That home is just 42 lakh rupees." },
        token,
      ),
      200,
    );
    expect(bad.ok).toBe(false);
    const good = expectStatus(
      await internal(
        `/calls/${start.callId}/check`,
        { text: "Your budget is ninety lakh." },
        token,
      ),
      200,
    );
    expect(good.ok).toBe(true);
    // The production target is under 50 ms (shown on Voice health); shared CI machines are
    // slower, so the test only guards against a check that has become far too slow.
    expect(good.ms).toBeLessThan(250);
    // The transcript keeps no Aadhaar number.
    const turns = await t.db.withOrg(a.orgId, (tx) =>
      tx.callTurn.findMany({ where: { callId: start.callId } }),
    );
    expect(turns.map((x) => x.text).join(" ")).not.toContain("2345 6789 0123");

    // Company B's call token cannot drive A's call; a token for another call cannot either.
    const forged = signToken(env.ADVISOR_SECRET, "call", { o: b.orgId, c: start.callId }, 60_000);
    expect(
      errorCode(
        await internal(
          `/calls/${start.callId}/check`,
          { text: "Hello." },
          { "x-call-token": forged },
        ),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");
    const other = signToken(env.ADVISOR_SECRET, "call", { o: a.orgId, c: randomUUID() }, 60_000);
    expect(
      errorCode(
        await internal(
          `/calls/${start.callId}/check`,
          { text: "Hello." },
          { "x-call-token": other },
        ),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");

    // How well a caller line was heard (ADR 0086): counts only, on caller lines only.
    const lines = await t.db.withOrg(a.orgId, (tx) =>
      tx.callTurn.findMany({ where: { callId: start.callId }, orderBy: { seq: "asc" } }),
    );
    const callerLine = lines.find((l) => l.speaker === "CALLER")!;
    // Any other line, or a number with no line, changes nothing.
    const otherSeq = lines.find((l) => l.speaker !== "CALLER")?.seq ?? 9999;
    expectStatus(
      await internal(
        `/calls/${start.callId}/hearing`,
        { seq: callerLine.seq, words: 6, edits: 3 },
        token,
      ),
      200,
    );
    expectStatus(
      await internal(
        `/calls/${start.callId}/hearing`,
        { seq: otherSeq, words: 6, edits: 6 },
        token,
      ),
      200,
    );
    // Another company's call token cannot write it.
    expect(
      errorCode(
        await internal(
          `/calls/${start.callId}/hearing`,
          { seq: callerLine.seq, words: 1, edits: 1 },
          { "x-call-token": forged },
        ),
      ),
    ).toBe("ADVISOR_TOKEN_INVALID");
    const measured = await t.db.withOrg(a.orgId, (tx) =>
      tx.callTurn.findMany({ where: { callId: start.callId, hearingWords: { not: null } } }),
    );
    expect(measured.map((l) => [l.seq, l.hearingWords, l.hearingEdits])).toEqual([
      [callerLine.seq, 6, 3],
    ]);

    // A caller turn whose words never came through is flagged automatically at the end.
    expectStatus(
      await internal(`/calls/${start.callId}/events`, { kind: "NOT_HEARD" }, token),
      200,
    );

    // Ending twice is harmless; one call.ended event.
    expectStatus(await internal(`/calls/${start.callId}/end`, {}, token), 200);
    expectStatus(await internal(`/calls/${start.callId}/end`, {}, token), 200);
    // Automatic flags are review tags with no reviewer, saved once however often it ends.
    const flags = await t.db.withOrg(a.orgId, (tx) =>
      tx.callReviewTag.findMany({ where: { callId: start.callId, tag: { startsWith: "AUTO_" } } }),
    );
    expect(flags.filter((f) => f.tag === "AUTO_NOT_HEARD")).toHaveLength(1);
    expect(flags.filter((f) => f.tag === "AUTO_MISHEARD").map((f) => f.turnSeq)).toEqual([
      callerLine.seq,
    ]);
    // The call page sums the measured lines.
    const page = expectStatus(await a.owner.browser.get(api(`/voice/calls/${start.callId}`)), 200);
    expect(page.hearing).toEqual({ lines: 1, words: 6, edits: 3 });
    // The call records the advisor prompt set it ran on (ADR 0088).
    const startedCall = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );
    expect(startedCall.promptVersion).toMatch(/^v\d+@/);
    // The quality page counts its problems and lists it among the worst calls; company B's
    // page never shows it.
    const quality = expectStatus(await a.viewer.browser.get(api("/voice/quality?days=1")), 200);
    const worst = quality.worst.find((w: { callId: string }) => w.callId === start.callId);
    expect(worst?.problems.map((p: { tag: string }) => p.tag)).toContain("AUTO_MISHEARD");
    expect(quality.byProblem.map((p: { tag: string }) => p.tag)).toContain("AUTO_MISHEARD");
    expect(
      quality.byPromptVersion.some((g: { key: string }) => g.key === startedCall.promptVersion),
    ).toBe(true);
    const qualityB = expectStatus(await b.owner.browser.get(api("/voice/quality?days=1")), 200);
    expect(qualityB.worst.some((w: { callId: string }) => w.callId === start.callId)).toBe(false);

    // Replay tests (ADR 0089): only what the model said can be saved, by people who manage
    // voice, on their own company's calls.
    const replays = `/voice/calls/${start.callId}/replays`;
    const badMoment = { turnSeq: callerLine.seq, tag: "AI_REPEATED_QUESTION" };
    expect(
      errorCode(await a.owner.browser.post(api(replays), { ...badMoment, tag: "AUTO_MISHEARD" })),
    ).toBe("VALIDATION_FAILED");
    expect(
      errorCode(await a.owner.browser.post(api(replays), { ...badMoment, turnSeq: 9999 })),
    ).toBe("VALIDATION_FAILED");
    expect(errorCode(await a.agent1.browser.post(api(replays), badMoment))).toBe("FORBIDDEN");
    expect(errorCode(await b.owner.browser.post(api(replays), badMoment))).toBe("NOT_FOUND");
    const saved = expectStatus(await a.owner.browser.post(api(replays), badMoment), 200);
    const again = expectStatus(await a.owner.browser.post(api(replays), badMoment), 200);
    expect(again.id).toBe(saved.id);
    expect(saved.lastPassed).toBeNull();
    const listB = expectStatus(await b.owner.browser.get(api("/voice/replays")), 200);
    expect(listB.items.some((r: { id: string }) => r.id === saved.id)).toBe(false);

    // Replaying it: the version's instructions, the conversation (numbers masked), then the
    // checker's verdict, saved on the case.
    const seen: ModelRequest[] = [];
    const replayModel: ModelAdapter = {
      name: "test:replay",
      async generate(request) {
        seen.push(request);
        const checking = request.system.includes("repeats a mistake");
        return {
          content: [
            {
              type: "text",
              text: checking
                ? '{"fixed": true, "why": "Moved on to the next question."}'
                : "Got it, Baner. Is it for yourself or as an investment?",
            },
          ],
          stopReason: "end_turn",
          usage: { inputTokens: 500, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 },
          model: "test:replay",
        };
      },
    };
    const engine = { db: t.db, model: replayModel, services: {} as never, usdToInr: 85 };
    expect(await runReplayCase(engine, a.orgId, saved.id, "v20")).toEqual({
      passed: true,
      why: "Moved on to the next question.",
    });
    expect(seen).toHaveLength(2);
    expect(seen[0]!.system).not.toContain("{{");
    expect(JSON.stringify(seen[0]!.messages)).not.toMatch(/\d{10}/);
    const after = expectStatus(
      await a.viewer.browser.get(api(`/voice/replays?callId=${start.callId}`)),
      200,
    );
    expect(after.items[0]).toMatchObject({ id: saved.id, lastPassed: true, lastVersion: "v20" });
    // Another company's id for the case finds nothing.
    await expect(runReplayCase(engine, b.orgId, saved.id, "v20")).rejects.toThrow(/not found/);

    expect(errorCode(await b.owner.browser.delete(api(`/voice/replays/${saved.id}`)))).toBe(
      "NOT_FOUND",
    );
    expectStatus(await a.owner.browser.delete(api(`/voice/replays/${saved.id}`)), 200);
    expect(flags.every((f) => f.reviewerUserId === null)).toBe(true);
    // Company B cannot see them.
    const leaked = await t.db.withOrg(b.orgId, (tx) =>
      tx.callReviewTag.findMany({ where: { callId: start.callId } }),
    );
    expect(leaked).toHaveLength(0);
    const ended = await t.db.withOrg(a.orgId, (tx) =>
      tx.outboxEvent.findMany({ where: { type: "call.ended" } }),
    );
    expect(
      ended.filter((e) => (e.payload as { callId: string }).callId === start.callId),
    ).toHaveLength(1);
    // Company B gets 404 for A's call; A's agent who does not own the contact too.
    expect(errorCode(await b.owner.browser.get(api(`/voice/calls/${start.callId}`)))).toBe(
      "NOT_FOUND",
    );
    const detail = expectStatus(
      await a.owner.browser.get(api(`/voice/calls/${start.callId}`)),
      200,
    );
    expect(detail.transcript.length).toBeGreaterThan(0);
  });

  it("an end report that arrives after the stuck-call sweep finished the call changes nothing", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const start = expectStatus(await inbound(number.e164), 200);
    const token = { "x-call-token": start.callToken };
    expectStatus(await internal(`/calls/${start.callId}/caller`, { text: "Hello" }, token), 200);
    // The agent stopped without reporting; the worker's sweep ended the call (see
    // apps/worker/test/voice.int.test.ts for the sweep and the after-call job).
    await t.db.withOrg(a.orgId, (tx) =>
      endCall(tx, start.callId, "COMPLETED", { failureReason: "STALE" }),
    );
    const swept = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );

    // The agent's report arrives late: accepted (the agent must not retry), nothing changes.
    expectStatus(
      await internal(`/calls/${start.callId}/end`, { status: "FAILED", reason: "LATE" }, token),
      200,
    );
    const after = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );
    expect(after.status).toBe("COMPLETED");
    expect(after.failureReason).toBe("STALE");
    expect(after.endedAt).toEqual(swept.endedAt);
    const ended = await t.db.withOrg(a.orgId, (tx) =>
      tx.outboxEvent.findMany({ where: { type: "call.ended" } }),
    );
    expect(
      ended.filter((e) => (e.payload as { callId: string }).callId === start.callId),
    ).toHaveLength(1);
  });

  it("'don't call me' withdraws call consent and ends the call", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const start = expectStatus(await inbound(number.e164), 200);
    const said = expectStatus(
      await internal(
        `/calls/${start.callId}/caller`,
        { text: "मुझे दोबारा कॉल मत करना" },
        { "x-call-token": start.callToken },
      ),
      200,
    );
    expect(said.action).toBe("END_DONT_CALL");
    const call = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );
    const consents = await t.db.withOrg(a.orgId, (tx) =>
      tx.consentRecord.findMany({ where: { contactId: call.contactId!, channel: "CALL" } }),
    );
    expect(consents.map((x) => x.status)).toEqual(["WITHDRAWN", "WITHDRAWN"]);
  });

  it("a misheard short reply keeps the call's language; a callback 'time' must name a time (10 Dec)", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const start = expectStatus(await inbound(number.e164), 200);
    const token = { "x-call-token": start.callToken };
    const say = async (text: string) =>
      expectStatus(await internal(`/calls/${start.callId}/caller`, { text }, token), 200);
    expect((await say("Hello, I am looking for a 2 BHK flat in Baner")).locale).toBe("en");
    expect((await say("ಅದೇನು ಇಲ್ಲ westing")).locale).toBe("en");
    expect((await say("Investment.")).locale).toBe("en");
    expectStatus(
      await internal(
        `/calls/${start.callId}/callback`,
        { preferredTime: "Investment.", reason: "MODEL_FAILED" },
        token,
      ),
      200,
    );
    const [call, turns] = await t.db.withOrg(a.orgId, (tx) =>
      Promise.all([
        tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
        tx.callTurn.findMany({ where: { callId: start.callId }, orderBy: { seq: "asc" } }),
      ]),
    );
    expect(call.languages).toEqual(["en"]);
    const note = turns.find((x) => x.text.startsWith("Callback requested"));
    expect(note?.text).toBe("Callback requested (no time given).");
    const tasks = await t.db.withOrg(a.orgId, (tx) =>
      tx.crmTask.findMany({ where: { contactId: call.contactId! } }),
    );
    expect(tasks.some((x) => x.title.includes("Investment"))).toBe(false);
  });

  it("stores a recording encrypted; the caller's objection stops it", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(60, 1)]);
    const upload = (callId: string, callToken: string) =>
      t.app.inject({
        method: "POST",
        url: api(`/internal/voice/calls/${callId}/recording`),
        headers: { ...SERVICE, "x-call-token": callToken, "content-type": "audio/wav" },
        payload: wav,
      });
    const one = expectStatus(await inbound(number.e164), 200);
    expectStatus(await upload(one.callId, one.callToken), 200);
    const stored = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: one.callId } }),
    );
    expect(stored.recordingState).toBe("STORED");
    expect(stored.recordingDeleteAt!.getTime()).toBeGreaterThan(Date.now() + 80 * 86_400_000);
    const file = t.storage.files.get(stored.recordingKey!);
    expect(file!.body.includes(Buffer.from("RIFF"))).toBe(false); // encrypted
    const played = await a.owner.browser.get(api(`/voice/calls/${one.callId}/recording`));
    expect(played.statusCode).toBe(200);
    expect(played.rawPayload.subarray(0, 4).toString()).toBe("RIFF");
    expect(played.headers["accept-ranges"]).toBe("bytes");
    // Safari plays audio only through byte ranges (owner, 11 Dec: no recording played).
    const size = played.rawPayload.length;
    const part = await a.owner.browser.request(
      "GET",
      api(`/voice/calls/${one.callId}/recording`),
      undefined,
      {
        headers: { range: "bytes=0-1" },
      },
    );
    expect(part.statusCode).toBe(206);
    expect(part.headers["content-range"]).toBe(`bytes 0-1/${size}`);
    expect(part.rawPayload.toString()).toBe("RI");
    const open = await a.owner.browser.request(
      "GET",
      api(`/voice/calls/${one.callId}/recording`),
      undefined,
      {
        headers: { range: "bytes=4-" },
      },
    );
    expect(open.statusCode).toBe(206);
    expect(open.rawPayload.equals(played.rawPayload.subarray(4))).toBe(true);
    const beyond = await a.owner.browser.request(
      "GET",
      api(`/voice/calls/${one.callId}/recording`),
      undefined,
      {
        headers: { range: `bytes=${size}-` },
      },
    );
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers["content-range"]).toBe(`bytes */${size}`);
    expect(errorCode(await b.owner.browser.get(api(`/voice/calls/${one.callId}/recording`)))).toBe(
      "NOT_FOUND",
    );

    const two = expectStatus(await inbound(number.e164), 200);
    const said = expectStatus(
      await internal(
        `/calls/${two.callId}/caller`,
        { text: "Please don't record this call" },
        { "x-call-token": two.callToken },
      ),
      200,
    );
    expect(said.stopRecording).toBe(true);
    expectStatus(await upload(two.callId, two.callToken), 200);
    const objected = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: two.callId } }),
    );
    expect(objected.recordingState).toBe("OBJECTED");
    expect(objected.recordingKey).toBeNull();
  });
});

describe("voice webhooks", () => {
  it("LiveKit: a bad signature is refused; a good one is stored once", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const start = expectStatus(await inbound(number.e164), 200);
    const call = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: start.callId } }),
    );
    const body = JSON.stringify({
      id: `EV_${randomUUID()}`,
      event: "participant_left",
      room: { name: call.roomName },
      participant: { identity: `caller-${call.id}`, kind: "SIP" },
    });
    const send = (auth: string) =>
      t.app.inject({
        method: "POST",
        url: api("/public/voice/webhooks/livekit"),
        headers: { authorization: auth, "content-type": "application/webhook+json" },
        payload: body,
      });
    expect(errorCode(await send("wrong"))).toBe("WEBHOOK_SIGNATURE_INVALID");
    expect(expectStatus(await send(t.voiceRooms.webhookAuth), 200)).toMatchObject({
      duplicate: false,
    });
    expect(expectStatus(await send(t.voiceRooms.webhookAuth), 200)).toMatchObject({
      duplicate: true,
    });
    const rows = await t.db.withOrg(a.orgId, (tx) =>
      tx.callWebhookEvent.findMany({ where: { callId: call.id } }),
    );
    expect(rows).toHaveLength(1);
  });

  it("Plivo: unsigned calls are refused; unknown numbers are ignored", async () => {
    const number = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const form = (to: string) =>
      new URLSearchParams({
        CallUUID: randomUUID(),
        To: to.slice(1),
        From: "919000000001",
        CallStatus: "completed",
        TotalCost: "0.75000",
      }).toString();
    const send = (payload: string) =>
      t.app.inject({
        method: "POST",
        url: api("/public/voice/webhooks/plivo"),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload,
      });
    expect(expectStatus(await send(form("+919999999999")), 200)).toMatchObject({ ignored: true });
    expect(errorCode(await send(form(number.e164)))).toBe("WEBHOOK_SIGNATURE_INVALID");
  });
});

describe("Talk to the advisor (text mode)", () => {
  it("runs a test call through the voice gateway without touching the CRM", async () => {
    const started = expectStatus(
      await a.owner.browser.post(api("/voice/test-calls"), { mode: "BROWSER_TEXT" }),
      200,
    );
    expect(started.opening).toContain("CRM Test Realty");
    const contactsBefore = await t.db.withOrg(a.orgId, (tx) => tx.contact.count());
    const turn = expectStatus(
      await a.owner.browser.post(api(`/voice/test-calls/${started.callId}/say`), {
        text: "I want a 2 BHK in Baner",
      }),
      200,
    );
    expect(turn.lines.length).toBeGreaterThan(0);
    expect(turn.grounding).not.toBe("FAILED");
    // Another person (even an admin of the same company) cannot drive this test call.
    expect(
      errorCode(
        await a.manager.browser.post(api(`/voice/test-calls/${started.callId}/say`), {
          text: "Hi",
        }),
      ),
    ).toBe("FORBIDDEN");
    expectStatus(
      await a.owner.browser.post(api(`/voice/test-calls/${started.callId}/end`), {}),
      200,
    );
    expect(await t.db.withOrg(a.orgId, (tx) => tx.contact.count())).toBe(contactsBefore);
    const detail = expectStatus(
      await a.owner.browser.get(api(`/voice/calls/${started.callId}`)),
      200,
    );
    expect(detail.testMode).toBe(true);
    expect(detail.status).toBe("COMPLETED");
    // Agents may not test (voice.test is for admins).
    expect(
      errorCode(await a.agent1.browser.post(api("/voice/test-calls"), { mode: "BROWSER_TEXT" })),
    ).toBe("FORBIDDEN");
  });

  it("a test call may act as a contact of this company only", async () => {
    const mine = await createContact(a.owner.browser, { name: "Manan Testwala" });
    const theirs = await createContact(b.owner.browser);
    const asContact = expectStatus(
      await a.owner.browser.post(api("/voice/test-calls"), {
        mode: "BROWSER_TEXT",
        contactId: mine.id,
      }),
      200,
    );
    // Talking as a contact previews the outgoing lead call (ADR 0070). Like a person rings:
    // first only "am I speaking with ...?", then, after a yes, the fixed lead line.
    expect(asContact.opening).toBe("Hello, am I speaking with Manan ji?");
    expect(asContact.opening).not.toMatch(/\bAI\b/);
    const second = expectStatus(
      await a.owner.browser.post(api(`/voice/test-calls/${asContact.callId}/say`), {
        text: "Yes, speaking",
      }),
      200,
    );
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].kind).toBe("PHRASE");
    expect(second.lines[0].text).toMatch(/enquir/);
    expect(second.lines[0].text).toContain("CRM Test Realty");
    // The next answer goes to the model as usual.
    const third = expectStatus(
      await a.owner.browser.post(api(`/voice/test-calls/${asContact.callId}/say`), {
        text: "I now want a 3 BHK anywhere in Bangalore",
      }),
      200,
    );
    expect(third.lines.length).toBeGreaterThan(0);
    expect(
      errorCode(
        await a.owner.browser.post(api("/voice/test-calls"), {
          mode: "BROWSER_TEXT",
          contactId: theirs.id,
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("a caller who says 'haan ji boliye' hears the lead line in Hindi (owner, 16 Dec)", async () => {
    const lead = await createContact(a.owner.browser, { name: "Manan Testwala" });
    const call = expectStatus(
      await a.owner.browser.post(api("/voice/test-calls"), {
        mode: "BROWSER_TEXT",
        contactId: lead.id,
      }),
      200,
    );
    expect(call.opening).toBe("Hello, am I speaking with Manan ji?");
    const second = expectStatus(
      await a.owner.browser.post(api(`/voice/test-calls/${call.callId}/say`), {
        text: "Haan ji boliye",
      }),
      200,
    );
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].kind).toBe("PHRASE");
    expect(second.lines[0].text).toContain("बोल रही हूँ");
    expect(second.lines[0].text).toContain("enquiry की थी");
    expect(second.lines[0].text).not.toMatch(/enquired/);
  });

  it("a male voice speaks as a man: his own name and the male Hindi forms", async () => {
    const before = expectStatus(await a.owner.browser.get(api("/voice/settings")), 200);
    expectStatus(
      await a.owner.browser.put(api("/voice/settings"), {
        ...before,
        voices: { ...before.voices, hi: "rahul_hi_conversational" },
      }),
      200,
    );
    try {
      const lead = await createContact(a.owner.browser, {
        name: "Manan Testwala",
        preferredLocale: "hi",
      });
      const call = expectStatus(
        await a.owner.browser.post(api("/voice/test-calls"), {
          mode: "BROWSER_TEXT",
          contactId: lead.id,
        }),
        200,
      );
      expect(call.opening).toBe("Hello, क्या मेरी बात Manan जी से हो रही है?");
      const second = expectStatus(
        await a.owner.browser.post(api(`/voice/test-calls/${call.callId}/say`), { text: "हाँ जी" }),
        200,
      );
      expect(second.lines[0].text).toContain("Rahul बोल रहा हूँ");
      expect(second.lines[0].text).not.toMatch(/रही हूँ|Asha/);
    } finally {
      expectStatus(await a.owner.browser.put(api("/voice/settings"), before), 200);
    }
  });

  it("plays a voice sample (a test tone without a Sarvam key) to people who manage voice", async () => {
    const res = await a.owner.browser.get(api("/voice/settings/sample?locale=hi&voice=priya"));
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/audio\/wav/);
    expect(res.rawPayload.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(
      errorCode(await a.agent1.browser.get(api("/voice/settings/sample?locale=hi&voice=priya"))),
    ).toBe("FORBIDDEN");
  });

  it("voice health reports percentiles", async () => {
    const h = expectStatus(await a.viewer.browser.get(api("/voice/health")), 200);
    expect(h.targets).toEqual({ p50Ms: 800, p95Ms: 1300 });
    expect(h.calls).toBeGreaterThan(0);
  });
});

describe("call screening gateway", () => {
  async function startOutboundCall(opts: { testMode?: boolean; contactId?: string | null } = {}) {
    const call = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.create({
        data: {
          organizationId: a.orgId,
          direction: "OUTBOUND",
          mode: "PHONE",
          status: "RINGING",
          contactId: opts.contactId ?? null,
          requestedByUserId: a.owner.user.id,
          testMode: opts.testMode ?? false,
          roomName: `call-${randomUUID()}`,
        },
      }),
    );
    const start = expectStatus(await internal(`/calls/${call.id}/start`, {}), 200);
    return {
      callId: call.id,
      callToken: start.callToken as string,
      opening: start.opening as string,
      system: start.system as string,
      cacheable: start.cacheable as string[],
    };
  }

  it("screens outbound call -> holds quietly -> runs normal opening when person speaks", async () => {
    const lead = await createContact(a.owner.browser, { name: "Screened Lead" });
    const { callId, callToken, opening } = await startOutboundCall({ contactId: lead.id });
    const h = { "x-call-token": callToken };

    const t1 = expectStatus(
      await internal(
        `/calls/${callId}/caller`,
        {
          text: "Hi, if you record your name and reason for calling, I'll see if this person is available.",
        },
        h,
      ),
      200,
    );
    expect(t1.action).toBe("SCREENED");
    expect(t1.reason).toBe("CALL_SCREENER");
    expect(t1.sayFirst[0]).toContain("AI assistant");
    expect(t1.sayFirst[0]).not.toContain("Screened");

    const t2 = expectStatus(
      await internal(`/calls/${callId}/caller`, { text: "Please stay on the line." }, h),
      200,
    );
    expect(t2.action).toBe("HOLD");
    expect(t2.sayFirst).toEqual([]);

    const t3 = expectStatus(await internal(`/calls/${callId}/caller`, { text: "Hello?" }, h), 200);
    expect(t3.action).toBe("SAY");
    expect(t3.sayFirst).toEqual([opening]);

    // Next turn: leadFollowUp still fires after the normal opening
    const t4 = expectStatus(
      await internal(`/calls/${callId}/caller`, { text: "Yes, speaking" }, h),
      200,
    );
    expect(t4.action).toBe("SAY");
    expect(t4.sayFirst[0]).toContain("CRM Test Realty");
  });

  it("a company in one city says it when nothing else is known about the lead (v17, short after the name check v18)", async () => {
    const setCities = async (serviceCities: string[]) =>
      expectStatus(await a.owner.browser.put(api("/advisor/settings"), { serviceCities }), 200);
    await setCities(["Bengaluru"]);
    try {
      const lead = await createContact(a.owner.browser, { name: "City Lead" });
      const { callId, callToken, opening, cacheable } = await startOutboundCall({
        contactId: lead.id,
      });
      expect(opening).toMatch(/City/);
      // Its voice may be kept (no customer details); the line with their name never is.
      expect(cacheable.join(" ")).toContain("You enquired about a property in Bengaluru.");
      expect(cacheable).not.toContain(opening);
      const t1 = expectStatus(
        await internal(
          `/calls/${callId}/caller`,
          { text: "Yes, speaking" },
          { "x-call-token": callToken },
        ),
        200,
      );
      // v18: after "yes", one short sentence without a second "Hi <name> ji".
      const said = t1.sayFirst.join(" ");
      expect(said).toContain("You enquired about a property in Bengaluru.");
      expect(said).not.toMatch(/Hi City/);
    } finally {
      await setCities([]);
    }
  });

  it("never names the enquired project up front; the city line instead (owner, 11 Dec)", async () => {
    expectStatus(
      await a.owner.browser.put(api("/advisor/settings"), { serviceCities: ["Bengaluru"] }),
      200,
    );
    try {
      const project = await createProject(a.owner.browser, { name: "Lake View Heights" });
      const lead = await createContact(a.owner.browser, { name: "Project Lead" });
      expectStatus(
        await a.owner.browser.post(api("/crm/enquiries"), {
          contactId: lead.id,
          purpose: "BUY_SELF_USE",
          projectIds: [project.id],
        }),
        201,
      );
      const { callId, callToken, system } = await startOutboundCall({ contactId: lead.id });
      const t1 = expectStatus(
        await internal(
          `/calls/${callId}/caller`,
          { text: "Yes, speaking" },
          { "x-call-token": callToken },
        ),
        200,
      );
      const said = t1.sayFirst.join(" ");
      expect(said).toContain("You enquired about a property in Bengaluru.");
      expect(said).not.toContain("Lake View");
      // v21 (owner, 13 Dec): the advisor is not even told the name until they ask which project.
      expect(system).not.toContain("Lake View");
      const h = { "x-call-token": callToken };
      const why = expectStatus(
        await internal(`/calls/${callId}/caller`, { text: "Tell me what is it regarding." }, h),
        200,
      );
      expect(why.modelMessage).not.toContain("Lake View");
      const which = expectStatus(
        await internal(`/calls/${callId}/caller`, { text: "Which project is this?" }, h),
        200,
      );
      expect(which.modelMessage).toContain("their enquiry was for Lake View Heights");
    } finally {
      await a.owner.browser.put(api("/advisor/settings"), { serviceCities: [] });
    }
  });

  it("a draft turn gives the same answer and saves nothing (head start, owner 16 Dec)", async () => {
    const lead = await createContact(a.owner.browser, { name: "Draft Lead" });
    const { callId, callToken } = await startOutboundCall({ contactId: lead.id });
    const h = { "x-call-token": callToken };
    expectStatus(await internal(`/calls/${callId}/caller`, { text: "Yes, speaking" }, h), 200);
    const turns = () => t.db.withOrg(a.orgId, (tx) => tx.callTurn.count({ where: { callId } }));
    const briefing = () =>
      t.db.withOrg(a.orgId, (tx) =>
        tx.call.findUniqueOrThrow({
          where: { id: callId },
          select: { briefing: true, playbookStage: true },
        }),
      );
    const before = { turns: await turns(), call: await briefing() };
    const text = "I want a 2 BHK in Whitefield, ready to move";
    const draft = expectStatus(
      await internal(`/calls/${callId}/caller`, { text, draft: true }, h),
      200,
    );
    expect(await turns()).toBe(before.turns);
    expect(await briefing()).toEqual(before.call);
    const real = expectStatus(await internal(`/calls/${callId}/caller`, { text }, h), 200);
    expect(await turns()).toBeGreaterThan(before.turns);
    expect(draft).toEqual(real);
  });

  it("asks once when unsure of the language, then follows the answer (v20, owner 11 Dec)", async () => {
    const lead = await createContact(a.owner.browser, { name: "Language Lead" });
    const { callId, callToken } = await startOutboundCall({ contactId: lead.id });
    const h = { "x-call-token": callToken };
    expectStatus(await internal(`/calls/${callId}/caller`, { text: "Yes, speaking" }, h), 200);
    const unsure = expectStatus(
      await internal(`/calls/${callId}/caller`, { text: "आप कौन?" }, h),
      200,
    );
    expect(unsure.action).toBe("SAY");
    expect(unsure.locale).toBe("en");
    expect(unsure.sayFirst.join(" ")).toContain("हिंदी में बात");
    expect(unsure.sayFirst.join(" ")).toContain("Or shall we continue in English?");
    const yes = expectStatus(await internal(`/calls/${callId}/caller`, { text: "haan" }, h), 200);
    expect(yes.action).toBe("RESPOND");
    expect(yes.locale).toBe("hi");
    // Once per call: another short hint is not asked about again.
    const again = expectStatus(await internal(`/calls/${callId}/caller`, { text: "ಹೌದು" }, h), 200);
    expect(again.action).toBe("RESPOND");
    const notes = await t.db.withOrg(a.orgId, (tx) =>
      tx.callTurn.findMany({ where: { callId, speaker: "SYSTEM" } }),
    );
    expect(notes.filter((n) => n.text.startsWith("Unsure of the caller's language"))).toHaveLength(
      1,
    );
  });

  it("notes in the transcript who ended the call (owner, 11 Dec)", async () => {
    const lead = await createContact(a.owner.browser, { name: "Hangup Lead" });
    const { callId, callToken } = await startOutboundCall({ contactId: lead.id });
    const h = { "x-call-token": callToken };
    expectStatus(await internal(`/calls/${callId}/events`, { kind: "CALLER_HUNG_UP" }, h), 200);
    expectStatus(await internal(`/calls/${callId}/events`, { kind: "ADVISOR_ENDED" }, h), 200);
    const notes = await t.db.withOrg(a.orgId, (tx) =>
      tx.callTurn.findMany({ where: { callId, speaker: "SYSTEM" }, orderBy: { seq: "asc" } }),
    );
    expect(notes.map((n) => n.text)).toEqual([
      "The caller hung up (or their line dropped).",
      "The advisor ended the call.",
    ]);
  });

  it("ends with NO_ANSWER / CALL_SCREENER when screener says person is unavailable", async () => {
    const { callId, callToken } = await startOutboundCall({ testMode: true });
    const h = { "x-call-token": callToken };

    const t1 = expectStatus(
      await internal(
        `/calls/${callId}/caller`,
        { text: "Hi, I'm Priya's assistant from Truecaller. May I know who's calling and why?" },
        h,
      ),
      200,
    );
    expect(t1.action).toBe("SCREENED");

    const t2 = expectStatus(
      await internal(
        `/calls/${callId}/caller`,
        { text: "They're busy right now, would you like to leave a message?" },
        h,
      ),
      200,
    );
    expect(t2.action).toBe("END_VOICEMAIL");
    expect(t2.reason).toBe("CALL_SCREENER");
    expect(t2.sayFirst).toEqual([]);
  });

  it("hangs up on a voicemail or network message heard later in the call, saying nothing (16 Dec)", async () => {
    const { callId, callToken } = await startOutboundCall({ testMode: true });
    const h = { "x-call-token": callToken };
    const first = expectStatus(
      await internal(`/calls/${callId}/caller`, { text: "Hello." }, h),
      200,
    );
    expect(first.action).not.toBe("END_VOICEMAIL");
    const later = expectStatus(
      await internal(
        `/calls/${callId}/caller`,
        {
          text: "At the tone. Please record your message. When you have finished recording, you may hang up.",
        },
        h,
      ),
      200,
    );
    expect(later.action).toBe("END_VOICEMAIL");
    expect(later.sayFirst).toEqual([]);
  });

  it("inbound calls never enter hold mode", async () => {
    const num = expectStatus(
      await addNumber(a, { e164: fakePhone(), purpose: "INBOUND_ADVISOR", series: "MOBILE" }),
      200,
    );
    const start = expectStatus(await inbound(num.e164), 200);
    const res = expectStatus(
      await internal(
        `/calls/${start.callId}/caller`,
        {
          text: "Hi, if you record your name and reason for calling, I'll see if this person is available.",
        },
        { "x-call-token": start.callToken },
      ),
      200,
    );
    expect(res.action).toBe("RESPOND");
  });
});
