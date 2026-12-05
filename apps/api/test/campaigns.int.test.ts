/**
 * Campaigns through the API: approval by a second person, the approved version must still
 * match at launch, the safety switches block launches, the calling window cannot be widened
 * past the law, CSV export needs its permission and hides phone numbers, and audiences of
 * another company are never found.
 */
import {
  createJourneyVersion,
  enterJourney,
  installStarterTemplates,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  api,
  Browser,
  enableTwoStep,
  errorCode,
  eventTypes,
  type IntApp,
  intApp,
  makePlatformAdmin,
  ownerQuery,
  person,
} from "./int-helpers.ts";
import { createContact, crmCompany, expectStatus } from "./crm-helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
  // The worker installs the starter templates when a company is created; no worker runs here.
  await t.db.withOrg(a.orgId, (tx) => installStarterTemplates(tx, a.orgId));
});
afterAll(async () => t?.close());

async function audience(br: Browser, tag: string) {
  return expectStatus(
    await br.post(api("/audiences"), { name: `Tag ${tag}`, kind: "FILTER", filter: { tag } }),
    201,
  ) as { id: string };
}

const body = (audienceId: string, extra: Record<string, unknown> = {}) => ({
  name: "Site visit reminder",
  purpose: "SERVICE",
  serviceReason: "Reminder of the site visit the buyer booked",
  channels: ["EMAIL"],
  variants: [{ key: "A", templateKey: "site_visit_reminder_1d", percent: 100 }],
  audienceId,
  startAt: new Date(Date.now() + 86_400_000).toISOString(),
  ...extra,
});

describe("approval by a second person", () => {
  it("a builder cannot approve their own campaign; a second approver can, then it launches", async () => {
    await createContact(a.manager.browser, { tags: ["visit"] });
    const aud = await audience(a.manager.browser, "visit");
    const c = expectStatus(await a.manager.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
      status: string;
    };
    expect(c.status).toBe("DRAFT");
    // Not submitted yet: cannot be approved or launched.
    expect(errorCode(await a.owner.browser.post(api(`/campaigns/${c.id}/approve`)))).toBe(
      "CAMPAIGN_STATE",
    );
    expectStatus(await a.manager.browser.post(api(`/campaigns/${c.id}/submit`)), 200);
    // The manager has no approve permission; launch without approval is refused.
    expect(errorCode(await a.manager.browser.post(api(`/campaigns/${c.id}/approve`)))).toBe(
      "FORBIDDEN",
    );
    expect(errorCode(await a.manager.browser.post(api(`/campaigns/${c.id}/launch`)))).toBe(
      "APPROVAL_REQUIRED",
    );
    const approved = expectStatus(
      await a.owner.browser.post(api(`/campaigns/${c.id}/approve`)),
      200,
    ) as { approvedBy: { id: string } | null };
    expect(approved.approvedBy?.id).toBe(a.owner.user.id);
    const launched = expectStatus(
      await a.manager.browser.post(api(`/campaigns/${c.id}/launch`)),
      200,
    ) as { status: string };
    expect(launched.status).toBe("SCHEDULED");
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["campaign.submitted", "campaign.approved", "campaign.updated"]),
    );
  });

  it("the owner who built a campaign still needs a second approver", async () => {
    const aud = await audience(a.owner.browser, "self");
    const c = expectStatus(await a.owner.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
    };
    expectStatus(await a.owner.browser.post(api(`/campaigns/${c.id}/submit`)), 200);
    expect(errorCode(await a.owner.browser.post(api(`/campaigns/${c.id}/approve`)))).toBe(
      "SELF_APPROVAL",
    );
  });

  it("a change after approval sends the campaign back to draft", async () => {
    const aud = await audience(a.manager.browser, "change");
    const c = expectStatus(await a.manager.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
    };
    expectStatus(await a.manager.browser.post(api(`/campaigns/${c.id}/submit`)), 200);
    expectStatus(await a.owner.browser.post(api(`/campaigns/${c.id}/approve`)), 200);
    const edited = expectStatus(
      await a.manager.browser.put(api(`/campaigns/${c.id}`), body(aud.id, { name: "Changed" })),
      200,
    ) as { status: string; approvedBy: unknown };
    expect(edited).toMatchObject({ status: "DRAFT", approvedBy: null });
    expect(errorCode(await a.manager.browser.post(api(`/campaigns/${c.id}/launch`)))).toBe(
      "CAMPAIGN_STATE",
    );
  });

  it("a SERVICE campaign needs a reason and no marketing template; voice is voice-only", async () => {
    const aud = await audience(a.manager.browser, "rules");
    const invalid = async (extra: Record<string, unknown>) =>
      errorCode(await a.manager.browser.post(api("/campaigns"), body(aud.id, extra)));
    expect(
      await invalid({
        variants: [{ key: "A", templateKey: "new_project_launch", percent: 100 }],
      }),
    ).toBe("CAMPAIGN_INVALID");
    expect(await invalid({ channels: ["EMAIL", "VOICE"], voiceGoal: "CONFIRM_SITE_VISIT" })).toBe(
      "CAMPAIGN_INVALID",
    );
    expect(
      await invalid({
        channels: ["VOICE"],
        variants: [],
        voiceGoal: "NEW_LAUNCH",
      }),
    ).toBe("CAMPAIGN_INVALID");
  });
});

describe("safety switches and the calling window", () => {
  it("'stop all outbound' blocks launches; only campaign managers may press it", async () => {
    const aud = await audience(a.manager.browser, "stop");
    const c = expectStatus(await a.manager.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
    };
    expectStatus(await a.manager.browser.post(api(`/campaigns/${c.id}/submit`)), 200);
    expectStatus(await a.owner.browser.post(api(`/campaigns/${c.id}/approve`)), 200);
    expect(
      errorCode(await a.agent1.browser.post(api("/outbound/stop-all"), { stopAll: true })),
    ).toBe("FORBIDDEN");
    expectStatus(await a.manager.browser.post(api("/outbound/stop-all"), { stopAll: true }), 200);
    try {
      expect(errorCode(await a.manager.browser.post(api(`/campaigns/${c.id}/launch`)))).toBe(
        "OUTBOUND_STOPPED",
      );
      // Company B is not affected.
      const other = expectStatus(await b.owner.browser.get(api("/outbound/settings")), 200) as {
        stopAll: boolean;
      };
      expect(other.stopAll).toBe(false);
    } finally {
      expectStatus(
        await a.manager.browser.post(api("/outbound/stop-all"), { stopAll: false }),
        200,
      );
    }
    expect(await eventTypes({ organizationId: a.orgId })).toContain("outbound.stop_all_changed");
  });

  it("only platform staff can press the emergency stop, and it blocks every company", async () => {
    const user = await person(t.db, "Staff");
    await makePlatformAdmin(user.id);
    const { code } = await enableTwoStep(t.db, user.id);
    const staff = new Browser(t.app);
    await staff.login(user.email);
    expectStatus(await staff.post(api("/auth/two-step"), { code: code() }), 200);

    const reason = { emergencyStop: true, reason: "Test of the emergency stop" };
    // Company owners are not platform staff: the switch does not exist for them.
    expect(errorCode(await a.owner.browser.post(api("/platform/outbound-stop"), reason))).toBe(
      "NOT_FOUND",
    );
    const aud = await audience(b.manager.browser, "emergency");
    await t.db.withOrg(b.orgId, (tx) => installStarterTemplates(tx, b.orgId));
    const c = expectStatus(await b.manager.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
    };
    expectStatus(await b.manager.browser.post(api(`/campaigns/${c.id}/submit`)), 200);
    expectStatus(await b.owner.browser.post(api(`/campaigns/${c.id}/approve`)), 200);
    expectStatus(await staff.post(api("/platform/outbound-stop"), reason), 200);
    try {
      expect(errorCode(await b.manager.browser.post(api(`/campaigns/${c.id}/launch`)))).toBe(
        "OUTBOUND_STOPPED",
      );
    } finally {
      expectStatus(
        await staff.post(api("/platform/outbound-stop"), {
          emergencyStop: false,
          reason: "Test finished",
        }),
        200,
      );
    }
    const audit = await ownerQuery(
      "SELECT count(*)::int AS n FROM platform_audit_events WHERE admin_user_id = $1",
      [user.id],
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it("the calling window cannot be set wider than 09:00 to 21:00", async () => {
    const current = expectStatus(
      await a.owner.browser.get(api("/outbound/settings")),
      200,
    ) as Record<string, unknown>;
    const settings = Object.fromEntries(
      Object.entries(current).filter(
        ([k]) =>
          !["stopAll", "stopAllChangedAt", "emergencyStop", "legalWindow", "holidays"].includes(k),
      ),
    );
    const res = await a.owner.browser.put(api("/outbound/settings"), {
      ...settings,
      callStartMinute: 8 * 60,
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expectStatus(
      await a.owner.browser.put(api("/outbound/settings"), {
        ...settings,
        callStartMinute: 9 * 60,
      }),
      200,
    );
    expect(errorCode(await a.manager.browser.put(api("/outbound/settings"), settings))).toBe(
      "FORBIDDEN",
    );
  });
});

describe("audiences, results and export", () => {
  it("another company's audience is never found", async () => {
    const aud = await audience(a.owner.browser, "private");
    expect(
      (
        await b.owner.browser.post(api(`/audiences/${aud.id}/eligibility`), {
          channels: ["EMAIL"],
          purpose: "SERVICE",
        })
      ).statusCode,
    ).toBe(404);
    expect(errorCode(await b.owner.browser.post(api("/campaigns"), body(aud.id)))).toBe(
      "CAMPAIGN_INVALID",
    );
  });

  it("CSV export needs campaigns.export, hides phone numbers and is audited", async () => {
    await createContact(a.owner.browser, { tags: ["csv"] });
    const aud = await audience(a.owner.browser, "csv");
    const c = expectStatus(await a.owner.browser.post(api("/campaigns"), body(aud.id)), 201) as {
      id: string;
    };
    expect(errorCode(await a.agent1.browser.get(api(`/campaigns/${c.id}/export.csv`)))).toBe(
      "FORBIDDEN",
    );
    const res = await a.owner.browser.get(api(`/campaigns/${c.id}/export.csv`));
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.body).not.toMatch(/\+91\d{10}/);
    expect(await eventTypes({ organizationId: a.orgId })).toContain("campaign.results_exported");
    const results = expectStatus(
      await a.owner.browser.get(api(`/campaigns/${c.id}/results`)),
      200,
    ) as { status: string };
    expect(results).toBeTruthy();
  });
});

describe("people inside a journey and simulated calls", () => {
  it("lists the people inside, a person can take one out (once), other companies get 404", async () => {
    const c = await createContact(a.owner.browser, { name: "Journey Person" });
    const journey = await t.db.withOrg(a.orgId, async (tx) => {
      const j = await tx.journey.create({
        data: {
          organizationId: a.orgId,
          name: "Hand test",
          trigger: "LEAD_CAPTURED",
          status: "ON",
        },
      });
      await createJourneyVersion(
        tx,
        j,
        [{ id: "wait", type: "WAIT", minutes: 60 }],
        ["REPLIED"],
        null,
        SYSTEM_ACTOR,
      );
      const on = await tx.journey.findUniqueOrThrow({ where: { id: j.id } });
      await enterJourney(tx, on, {
        contactId: c.id,
        triggerKey: `lead:${c.id}`,
        context: {},
        now: new Date(),
      });
      return on;
    });
    const people = expectStatus(
      await a.owner.browser.get(api(`/journeys/${journey.id}/people`)),
      200,
    );
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({
      contactName: "Journey Person",
      status: "ACTIVE",
      version: 1,
    });
    expect((await b.owner.browser.get(api(`/journeys/${journey.id}/people`))).statusCode).toBe(404);
    // A viewer may look but not take anyone out.
    expect(
      (
        await a.viewer.browser.post(
          api(`/journeys/${journey.id}/people/${people[0].id}/remove`),
          {},
        )
      ).statusCode,
    ).toBe(403);
    const removed = expectStatus(
      await a.owner.browser.post(api(`/journeys/${journey.id}/people/${people[0].id}/remove`), {}),
      200,
    );
    expect(removed).toEqual({ removed: true });
    const again = expectStatus(
      await a.owner.browser.post(api(`/journeys/${journey.id}/people/${people[0].id}/remove`), {}),
      200,
    );
    expect(again).toEqual({ removed: false });
    const after = expectStatus(
      await a.owner.browser.get(api(`/journeys/${journey.id}/people`)),
      200,
    );
    expect(after[0]).toMatchObject({ status: "EXITED", exitReason: "REMOVED_BY_HAND" });
    expect(await eventTypes({ organizationId: a.orgId })).toContain("journey.person_removed");
  });

  it("the simulator ends a dialled call as voicemail, once", async () => {
    const call = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.create({
        data: {
          organizationId: a.orgId,
          direction: "OUTBOUND",
          mode: "PHONE",
          status: "RINGING",
          fromNumber: "+919000000001",
          toNumber: "+919000000002",
          roomName: `call-sim-${Date.now()}`,
          providerCallId: `fake-sip-${Date.now()}-${Math.random()}`,
        },
      }),
    );
    const listed = expectStatus(await a.owner.browser.get(api("/simulator/calls")), 200);
    expect(listed.find((x: { id: string }) => x.id === call.id)).toMatchObject({ dialled: true });
    expectStatus(
      await a.owner.browser.post(api(`/simulator/calls/${call.id}/end`), { result: "VOICEMAIL" }),
      200,
    );
    const ended = await t.db.withOrg(a.orgId, (tx) =>
      tx.call.findUniqueOrThrow({ where: { id: call.id } }),
    );
    expect(ended).toMatchObject({ status: "NO_ANSWER", failureReason: "VOICEMAIL" });
    expect(
      (await a.owner.browser.post(api(`/simulator/calls/${call.id}/end`), { result: "ANSWERED" }))
        .statusCode,
    ).toBe(409);
    expect((await b.owner.browser.get(api("/simulator/calls"))).json()).not.toContainEqual(
      expect.objectContaining({ id: call.id }),
    );
  });
});
