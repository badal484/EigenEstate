/**
 * Call tracking over the voice gateway (ADR 0096, prompt v25+): a budget is saved only once the
 * caller heard it back, nothing they did not say is saved, and no question comes a third time.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, crmCompany, expectStatus } from "./crm-helpers.ts";
import { testEnv } from "./helpers.ts";
import { api, type IntApp, intApp } from "./int-helpers.ts";

const SERVICE = { "x-advisor-service-token": testEnv().ADVISOR_SERVICE_TOKEN };
let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;

beforeAll(async () => {
  t = await intApp({ env: { ADVISOR_PROMPT_VERSION: "v25" } });
  a = await crmCompany(t);
});
afterAll(async () => t?.close());

async function call() {
  const lead = await createContact(a.owner.browser, { name: "Tracked Lead" });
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
  const { callToken } = await post("/start", {});
  let seq = 1000;
  return {
    /** What the advisor spoke (the voice agent reports it after the reply). */
    spoke: (text: string) =>
      t.db.withOrg(a.orgId, async (tx) => {
        const last = await tx.callTurn.findFirst({
          where: { callId: row.id },
          orderBy: { seq: "desc" },
        });
        seq = (last?.seq ?? seq) + 1;
        await tx.callTurn.create({
          data: {
            organizationId: a.orgId,
            callId: row.id,
            seq,
            speaker: "AGENT",
            text,
            atMs: seq * 1000,
          },
        });
      }),
    hears: (text: string, extra: object = {}) => post("/caller", { text, ...extra }, callToken),
    save: (input: object) => post("/tools/update_requirements", { input, locale: "en" }, callToken),
    check: (text: string, retried = false) => post("/check", { text, retried }, callToken),
    requirement: () =>
      t.db.withOrg(a.orgId, async (tx) => {
        const e = await tx.enquiry.findFirst({ where: { contactId: lead.id } });
        return (e?.requirement ?? {}) as Record<string, unknown>;
      }),
  };
}

describe("call tracking (v25)", () => {
  it("saves a budget only after the caller heard it back", async () => {
    const c = await call();
    await c.hears("Yes, speaking.");
    await c.spoke("What budget do you have in mind?");
    await c.hears("Around 80 lakh.");
    const noted = await c.save({ budgetMaxRupees: 8_000_000 });
    expect(noted.ok).toBe(true);
    expect(JSON.stringify(noted.result)).toContain("heard it back");
    expect(JSON.stringify(await c.requirement())).not.toContain("800000000");
    await c.spoke("80 lakh, okay. Is it for your own use or investment?");
    // A draft turn writes nothing.
    await c.hears("For my own use.", { draft: true });
    expect(JSON.stringify(await c.requirement())).not.toContain("800000000");
    await c.hears("For my own use.");
    expect(JSON.stringify(await c.requirement())).toContain("800000000");
  });

  it("drops a misheard budget the caller corrects", async () => {
    const c = await call();
    await c.hears("Yes, speaking.");
    await c.spoke("What budget do you have in mind?");
    await c.hears("4.5 crore.");
    await c.save({ budgetMaxRupees: 45_000_000 });
    await c.spoke("4.5 crore, okay. Is it for your own use or investment?");
    await c.hears("No, 1.5 crore.");
    await c.save({ budgetMaxRupees: 15_000_000 });
    await c.spoke("Sorry, 1.5 crore.");
    await c.hears("Yes, right.");
    const saved = JSON.stringify(await c.requirement());
    expect(saved).toContain("1500000000");
    expect(saved).not.toContain("4500000000");
  });

  it("does not save what the caller never said", async () => {
    const c = await call();
    await c.hears("Yes, speaking.");
    await c.spoke("2 BHK or 3 BHK?");
    await c.hears("Both will work.");
    const r = await c.save({ readiness: "EITHER" });
    expect(JSON.stringify(r.result)).toContain("did not say it");
    expect(await c.requirement()).not.toHaveProperty("readiness");
  });

  it("refuses a question already asked twice, and a made-up yes about the home", async () => {
    const c = await call();
    await c.hears("Yes, speaking.");
    await c.spoke("What is your budget?");
    await c.hears("The location should be good.");
    await c.spoke("And what budget do you have in mind?");
    await c.hears("Is river water available there?");
    const again = await c.check("So what is your budget?");
    expect(again.ok).toBe(false);
    expect(again.misses[0].kind).toBe("REPEATED");
    // Never silence: the second try of the turn lets the question through.
    expect((await c.check("So what is your budget?", true)).ok).toBe(true);
    for (const retried of [false, true]) {
      expect((await c.check("Yes, river water is available there.", retried)).ok).toBe(false);
    }
    expect((await c.check("I'm not sure about the water, our team will tell you.")).ok).toBe(true);
  });
});
