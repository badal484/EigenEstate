/**
 * Two openings, half and half (ADR 0097): off unless the company is listed, the same person hears
 * the same one, only comparable calls are marked, and the results query counts people right.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openingArm } from "@eigen/agent";
import { createContact, crmCompany, expectStatus } from "./crm-helpers.ts";
import { testEnv } from "./helpers.ts";
import { api, type IntApp, intApp } from "./int-helpers.ts";

const SERVICE = { "x-advisor-service-token": testEnv().ADVISOR_SERVICE_TOKEN };
const TODAY = "Is this a good time to talk?";
const NEW = "Are you still looking?";
let off: IntApp;
let on: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
const people: { A: string[]; B: string[] } = { A: [], B: [] };

beforeAll(async () => {
  off = await intApp({ env: { ADVISOR_PROMPT_VERSION: "v25" } });
  a = await crmCompany(off);
  on = await intApp({
    env: { ADVISOR_PROMPT_VERSION: "v25", VOICE_OPENING_TEST_ORGS: a.orgId },
  });
  expectStatus(
    await a.owner.browser.put(api("/advisor/settings"), { serviceCities: ["Bengaluru"] }),
    200,
  );
  for (let i = 0; i < 40 && (people.A.length < 2 || people.B.length < 2); i++) {
    const lead = await createContact(a.owner.browser, { name: "Opening Lead" });
    people[openingArm(lead.id)].push(lead.id);
  }
});
afterAll(async () => {
  await on?.close();
  await off?.close();
});

async function ring(t: IntApp, contactId: string, testMode = false) {
  const row = await off.db.withOrg(a.orgId, (tx) =>
    tx.call.create({
      data: {
        organizationId: a.orgId,
        direction: "OUTBOUND",
        mode: "PHONE",
        status: "RINGING",
        contactId,
        requestedByUserId: a.owner.user.id,
        roomName: `call-${randomUUID()}`,
        testMode,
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
  const said = (await post("/caller", { text: "Yes, speaking." }, callToken)).sayFirst.join(" ");
  const call = await off.db.withOrg(a.orgId, (tx) =>
    tx.call.findUniqueOrThrow({ where: { id: row.id } }),
  );
  return {
    id: row.id,
    said: said as string,
    mark: (call.briefing as { openingTest?: string }).openingTest,
  };
}

describe("two openings, half and half", () => {
  it("changes nothing while it is off", async () => {
    const c = await ring(off, people.B[0]!);
    expect(c.said).toContain(TODAY);
    expect(c.mark).toBeUndefined();
  });

  it("gives each person their opening and marks the call", async () => {
    const [x, y, again] = [
      await ring(on, people.A[0]!),
      await ring(on, people.B[0]!),
      await ring(on, people.B[0]!),
    ];
    expect(x).toMatchObject({ mark: "A", said: expect.stringContaining(TODAY) });
    expect(y).toMatchObject({ mark: "B", said: expect.stringContaining(NEW) });
    expect(y.said).not.toContain(TODAY);
    expect(again.said).toBe(y.said);
  });

  it("leaves test calls out", async () => {
    const c = await ring(on, people.B[1]!, true);
    expect(c.said).toContain(TODAY);
    expect(c.mark).toBeUndefined();
  });

  it("counts people, not voicemails or second calls", async () => {
    const other = await crmCompany(off);
    const orgId = other.orgId;
    const call = async (
      arm: "A" | "B",
      caller: string[],
      extra: { contactId?: string; hungUp?: boolean; outcome?: "NOT_INTERESTED" } = {},
    ) => {
      const contactId =
        extra.contactId ?? (await createContact(other.owner.browser, { name: "Count Lead" })).id;
      await off.db.withOrg(orgId, async (tx) => {
        const at = new Date();
        const c = await tx.call.create({
          data: {
            organizationId: orgId,
            direction: "OUTBOUND",
            mode: "PHONE",
            status: "COMPLETED",
            contactId,
            requestedByUserId: other.owner.user.id,
            roomName: `call-${randomUUID()}`,
            startedAt: at,
            answeredAt: at,
            endedAt: at,
            outcome: extra.outcome,
            briefing: { openingTest: arm, leadFollowUps: { en: "The opening." } },
          },
        });
        const lines = [
          ["AGENT", "Hello?"],
          ["CALLER", caller[0]!],
          ["AGENT", "The opening."],
          ...caller.slice(1).map((text) => ["CALLER", text]),
          ...(extra.hungUp ? [["SYSTEM", "The caller hung up (or their line dropped)."]] : []),
        ];
        await tx.callTurn.createMany({
          data: lines.map(([speaker, text], i) => ({
            organizationId: orgId,
            callId: c.id,
            seq: i + 1,
            speaker: speaker as "AGENT",
            text: text!,
            atMs: i * 1000,
          })),
        });
      });
      return contactId;
    };
    const first = await call("A", ["Yes."], { hungUp: true });
    await call("A", ["Yes.", "Tell me.", "Whitefield."], { contactId: first }); // a second call
    await call("A", ["The person is not available, speak after the tone."]);
    await call("B", ["Yes.", "Yes, still looking.", "Whitefield."]);
    await call("B", ["Yes.", "No."], { outcome: "NOT_INTERESTED" });

    const sql = readFileSync(new URL("../scripts/opening-test.sql", import.meta.url), "utf8");
    const mine = sql.replace(
      "WHERE c.briefing",
      `WHERE c.organization_id = '${orgId}' AND c.briefing`,
    );
    expect(mine).not.toBe(sql);
    const rows = await off.db.withOrg(orgId, (tx) => tx.$queryRawUnsafe(mine));
    expect(rows).toEqual([
      {
        opening: "A",
        people: 1,
        stayed: 0,
        stayed_percent: 0,
        left: 1,
        not_looking: 0,
        callback: 0,
      },
      {
        opening: "B",
        people: 2,
        stayed: 1,
        stayed_percent: 50,
        left: 0,
        not_looking: 1,
        callback: 0,
      },
    ]);
  });
});
