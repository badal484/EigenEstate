/**
 * Honest handovers over the voice gateway (ADR 0098, prompt v26+). Owner, 25 Dec call: "connect
 * me with your founder" got "I'm connecting you to a team member", two transfers ran at once and
 * "I don't want team members, I want the founder" ended the call as "no call back".
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, crmCompany, expectStatus, fakePhone } from "./crm-helpers.ts";
import { testEnv } from "./helpers.ts";
import { api, type IntApp, intApp } from "./int-helpers.ts";

const SERVICE = { "x-advisor-service-token": testEnv().ADVISOR_SERVICE_TOKEN };
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 };
let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;

beforeAll(async () => {
  t = await intApp({ env: { ADVISOR_PROMPT_VERSION: "v26" } });
  a = await crmCompany(t);
  // Radhe takes transfers at any hour, so the test does not depend on the clock.
  const s = expectStatus(await a.owner.browser.get(api("/voice/settings")), 200);
  expectStatus(
    await a.owner.browser.put(api("/voice/settings"), {
      ...s,
      transferList: [{ name: "Radhe", phone: fakePhone(), locales: [], hours: ALWAYS }],
    }),
    200,
  );
  await t.db.withOrg(a.orgId, (tx) =>
    tx.advisorSettings.updateMany({
      where: { organizationId: a.orgId },
      data: { workingDays: ALWAYS.days, workStartMinute: 0, workEndMinute: 1440 },
    }),
  );
});
afterAll(async () => t?.close());

async function call() {
  const lead = await createContact(a.owner.browser, { name: "Handover Lead" });
  const row = await t.db.withOrg(a.orgId, (tx) =>
    tx.call.create({
      data: {
        organizationId: a.orgId,
        direction: "OUTBOUND",
        mode: "PHONE",
        status: "RINGING",
        contactId: lead.id,
        requestedByUserId: a.owner.user.id,
        roomName: `call-${randomUUID()}`,
      },
    }),
  );
  const post = async (path: string, body: object, token?: string) =>
    expectStatus(
      await t.app.inject({
        method: "POST",
        url: api(`/internal/voice/calls/${row.id}${path}`),
        headers: { ...SERVICE, ...(token ? { "x-call-token": token } : {}) },
        payload: body,
      }),
      200,
    );
  const start = await post("/start", {});
  const token = start.callToken as string;
  return {
    start,
    hears: (text: string) => post("/caller", { text }, token),
    transfer: () => post("/transfer", { reason: "CUSTOMER_ASKED", locale: "en" }, token),
    result: (body: object) => post("/transfer/result", { locale: "en", ...body }, token),
    handoff: () =>
      post("/tools/handoff_to_human", { input: { reason: "CUSTOMER_ASKED" }, locale: "en" }, token),
    system: () =>
      t.db.withOrg(a.orgId, (tx) =>
        tx.callTurn.findMany({
          where: { callId: row.id, speaker: "SYSTEM" },
          orderBy: { seq: "asc" },
          select: { text: true },
        }),
      ),
  };
}

describe("honest handovers (v26)", () => {
  it("tells the advisor who can join live, and that anyone else only calls back", async () => {
    const c = await call();
    expect(c.start.honestHandover).toBe(true);
    expect(c.start.system).toContain("Team on this call: only Radhe can join this call live");
    expect(c.start.system).toContain("the founder, the owner, a manager, anyone by name");
  });

  it("asking for a person goes to the advisor, not to a fixed line", async () => {
    const c = await call();
    const turn = await c.hears("Can you connect me with a real person");
    expect(turn.action).toBe("RESPOND");
    expect(turn.modelMessage).toContain("They asked for a person");
    // Legal questions still go to a person at once.
    const legal = await c.hears("I need legal advice about the title dispute");
    expect(legal.action).toBe("HANDOVER");
  });

  it("names the person, tries once, says why it failed and lets the advisor answer", async () => {
    const c = await call();
    const plan = await c.transfer();
    expect(plan.target.name).toBe("Radhe");
    expect(plan.say).toBe("Sure, let me see if Radhe is free. Please stay on the line.");
    // While it rings: no second transfer, and the advisor is told why.
    const again = await c.handoff();
    expect(again.ok).toBe(false);
    expect(again.errorCode).toBe("ALREADY_TRIED");
    expect((await c.transfer()).target).toBeNull();
    // The advisor keeps the caller company while it rings.
    const waiting = await c.hears("Can you send someone to pick me up from the airport");
    expect(waiting.modelMessage).toContain("Radhe's phone is ringing");
    expect(waiting.modelMessage).toContain("never say goodbye");

    const failed = await c.result({ answered: false, failure: "LINE_ERROR" });
    expect(failed.say).toContain("couldn't get through to Radhe");
    const lines = (await c.system()).map((s) => s.text);
    expect(lines).toContain(
      "Transfer requested again (CUSTOMER_ASKED); not dialled, one try per call.",
    );
    expect(lines).toContain(
      "The transfer to Radhe did not go through (the line refused the call).",
    );

    // The next words are the advisor's to understand, with a note once.
    const next = await c.hears("I don't want team members, I want the founder");
    expect(next.action).toBe("RESPOND");
    expect(next.modelMessage).toContain("You just tried to connect them to Radhe");
    expect(next.modelMessage).toContain("in the schedule_callback note");
    expect(next.modelMessage).toContain("never end the call just because they don't want the team");
    const later = await c.hears("Tomorrow at five");
    expect(later.modelMessage).not.toContain("You just tried to connect them");
    // And never a second try after a failure.
    expect((await c.handoff()).errorCode).toBe("ALREADY_TRIED");
  });

  it("a busy phone gets its own answer", async () => {
    const c = await call();
    await c.transfer();
    const busy = await c.result({ answered: false, failure: "BUSY" });
    expect(busy.say).toBe(
      "Sorry, Radhe seems to be on another call. I'll ask them to call you back. What time suits you?",
    );
    expect((await c.system()).map((s) => s.text)).toContain(
      "Radhe's phone was busy (on another call or declined).",
    );
    const next = await c.hears("Okay");
    expect(next.modelMessage).toContain("their phone was busy");
  });
});
