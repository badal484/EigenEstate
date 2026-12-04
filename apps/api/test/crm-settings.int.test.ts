import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, errorCode, type IntApp, intApp } from "./int-helpers.ts";
import { createContact, createDeal, crmCompany, expectStatus, pipeline } from "./crm-helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

describe("pipeline and teams", () => {
  it("companies rename, add and hide stages; stages with deals cannot be removed", async () => {
    const stages = await pipeline(a.owner.browser);
    const c = await createContact(a.owner.browser);
    await createDeal(a.owner.browser, c.id);
    const body = (list: typeof stages) => ({
      stages: list.map((s) => ({
        id: s.id,
        key: s.key,
        name: (s as { name?: Record<string, string> }).name ?? {},
        type: s.type,
        probability: 10,
        isActive: true,
      })),
    });
    const custom = {
      name: { en: "Token paid", hi: "टोकन भुगतान" },
      type: "OPEN",
      probability: 70,
      isActive: true,
    };
    expectStatus(
      await a.owner.browser.put(api("/crm/pipeline"), {
        stages: [...body(stages).stages.slice(0, 6), custom, ...body(stages).stages.slice(6)],
      }),
      200,
    );
    const after = await pipeline(a.owner.browser);
    expect(after).toHaveLength(12);
    expect(after[6]).toMatchObject({ key: null, name: { en: "Token paid", hi: "टोकन भुगतान" } });
    // The first stage holds a deal: leaving it out is refused.
    expect(errorCode(await a.owner.browser.put(api("/crm/pipeline"), body(after.slice(1))))).toBe(
      "CONFLICT",
    );
    expect(
      errorCode(
        await a.owner.browser.put(api("/crm/pipeline"), {
          stages: [
            { type: "WON", name: { en: "Won" } },
            { type: "LOST", name: { en: "Lost" } },
          ],
        }),
      ),
    ).toBe("VALIDATION_FAILED");
    expect(errorCode(await a.manager.browser.put(api("/crm/pipeline"), body(after)))).toBe(
      "FORBIDDEN",
    );
    expect((await pipeline(b.owner.browser)).map((s) => s.id)).not.toContain(after[6]!.id);
  });

  it("teams accept only members of this company", async () => {
    expect(
      (
        await a.owner.browser.post(api("/crm/teams"), {
          name: "Mixed",
          memberUserIds: [b.owner.user.id],
        })
      ).statusCode,
    ).toBe(404);
    const team = expectStatus(
      await a.owner.browser.post(api("/crm/teams"), {
        name: "North",
        memberUserIds: [a.agent1.user.id],
      }),
      201,
    );
    expect(
      expectStatus(await a.agent1.browser.get(api("/crm/teams")), 200).map(
        (x: { id: string }) => x.id,
      ),
    ).toContain(team.id);
    expect(errorCode(await a.agent1.browser.post(api("/crm/teams"), { name: "Mine" }))).toBe(
      "FORBIDDEN",
    );
    expect((await b.owner.browser.delete(api(`/crm/teams/${team.id}`))).statusCode).toBe(404);
    expectStatus(await a.owner.browser.delete(api(`/crm/teams/${team.id}`)), 200);
  });
});
