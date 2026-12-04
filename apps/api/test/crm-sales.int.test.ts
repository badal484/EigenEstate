import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changeRequirement, expireHold } from "@eigen/db";
import { api, errorCode, eventTypes, type IntApp, intApp } from "./int-helpers.ts";
import {
  createContact,
  createDeal,
  createPriceList,
  createProject,
  createUnit,
  crmCompany,
  expectStatus,
  pipeline,
} from "./crm-helpers.ts";

let t: IntApp;
let a: Awaited<ReturnType<typeof crmCompany>>;
let b: Awaited<ReturnType<typeof crmCompany>>;
beforeAll(async () => {
  t = await intApp();
  a = await crmCompany(t);
  b = await crmCompany(t);
});
afterAll(async () => t?.close());

const system = { type: "SYSTEM" as const, label: "AI advisor (test)" };

describe("enquiries and requirement history", () => {
  it("keeps every version; the AI advisor only adds, conflicts go to a person", async () => {
    const c = await createContact(a.agent1.browser);
    const e = expectStatus(
      await a.agent1.browser.post(api("/crm/enquiries"), {
        contactId: c.id,
        purpose: "BUY_SELF_USE",
        requirement: { budgetMaxMinor: "900000000", unitTypes: ["BHK2"], cities: ["Pune"] },
      }),
      201,
    );
    expect(e).toMatchObject({ requirementVersion: 1, ownerUserId: a.agent1.user.id });
    // The AI fills empty fields and adds list items...
    await t.db.withOrg(a.orgId, (tx) =>
      changeRequirement(
        tx,
        a.orgId,
        e.id,
        { localities: ["Baner"], unitTypes: ["BHK3"], budgetMaxMinor: "1200000000" },
        "AI_ADVISOR",
        system,
      ),
    );
    const after = expectStatus(await a.agent1.browser.get(api(`/crm/enquiries/${e.id}`)), 200);
    expect(after.requirement.localities).toEqual(["Baner"]);
    expect(after.requirement.unitTypes).toEqual(["BHK2", "BHK3"]);
    // ...but never overwrites the budget: that becomes a suggestion.
    expect(after.requirement.budgetMaxMinor).toBe("900000000");
    expect(after.pendingSuggestions).toBe(1);
    // Even "clearing" by the AI is not allowed.
    await t.db.withOrg(a.orgId, (tx) =>
      changeRequirement(tx, a.orgId, e.id, { cities: [] }, "AI_ADVISOR", system),
    );
    expect(
      expectStatus(await a.agent1.browser.get(api(`/crm/enquiries/${e.id}`)), 200).requirement
        .cities,
    ).toEqual(["Pune"]);
    const sugg = expectStatus(
      await a.agent1.browser.get(api(`/crm/enquiries/${e.id}/suggestions`)),
      200,
    );
    expect(sugg[0]).toMatchObject({
      field: "budgetMaxMinor",
      currentValue: "900000000",
      suggestedValue: "1200000000",
      status: "PENDING",
    });
    expectStatus(
      await a.agent1.browser.post(api(`/crm/suggestions/${sugg[0].id}/resolve`), { accept: true }),
      200,
    );
    const final = expectStatus(await a.agent1.browser.get(api(`/crm/enquiries/${e.id}`)), 200);
    expect(final.requirement.budgetMaxMinor).toBe("1200000000");
    const history = expectStatus(
      await a.agent1.browser.get(api(`/crm/enquiries/${e.id}/requirement-history`)),
      200,
    );
    expect(history.map((h: { source: string }) => h.source)).toEqual([
      "USER",
      "AI_ADVISOR",
      "USER",
    ]);
    // A person's save replaces the whole requirement, with a version check.
    const stale = await a.agent1.browser.put(api(`/crm/enquiries/${e.id}/requirement`), {
      requirement: { cities: ["Mumbai"] },
      baseVersion: 1,
    });
    expect(errorCode(stale)).toBe("VERSION_CONFLICT");
    const saved = expectStatus(
      await a.agent1.browser.put(api(`/crm/enquiries/${e.id}/requirement`), {
        requirement: { cities: ["Mumbai"] },
        baseVersion: final.requirementVersion,
      }),
      200,
    );
    expect(saved.requirement).toMatchObject({ cities: ["Mumbai"], budgetMaxMinor: null });
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining([
        "enquiry.requirement_changed",
        "enquiry.suggestion_created",
        "enquiry.suggestion_resolved",
      ]),
    );
    expect((await a.agent2.browser.get(api(`/crm/enquiries/${e.id}`))).statusCode).toBe(404);
    expect(
      (await b.owner.browser.get(api(`/crm/enquiries/${e.id}/requirement-history`))).statusCode,
    ).toBe(404);
  });

  it("assigns new enquiries by round-robin rules filtered by project, language or city", async () => {
    const p = await createProject(a.owner.browser);
    const rule = expectStatus(
      await a.owner.browser.post(api("/crm/assignment-rules"), {
        name: "Project desk",
        userIds: [a.agent1.user.id, a.agent2.user.id],
        projectId: p.id,
      }),
      201,
    );
    const owners = [];
    for (let i = 0; i < 4; i++) {
      const c = await createContact(a.owner.browser);
      const e = expectStatus(
        await a.manager.browser.post(api("/crm/enquiries"), {
          contactId: c.id,
          purpose: "BUY_INVESTMENT",
          projectIds: [p.id],
        }),
        201,
      );
      owners.push(e.ownerUserId);
    }
    expect(owners).toEqual([
      a.agent1.user.id,
      a.agent2.user.id,
      a.agent1.user.id,
      a.agent2.user.id,
    ]);
    // A lead for another project does not match the rule: the creator keeps it.
    const c = await createContact(a.owner.browser);
    const other = expectStatus(
      await a.manager.browser.post(api("/crm/enquiries"), { contactId: c.id, purpose: "RENT" }),
      201,
    );
    expect(other.ownerUserId).toBe(a.manager.user.id);
    expectStatus(await a.owner.browser.delete(api(`/crm/assignment-rules/${rule.id}`)), 200);
  });

  it("matches available units and listings, closest first", async () => {
    const p = await createProject(a.owner.browser, { city: "Nashik", locality: "Gangapur" });
    await createPriceList(a.owner.browser, p.id, {
      otherCharges: [],
      parkingMinorEach: "0",
      plcMinorPerSqft: {},
      floorRiseMinorPerSqftPerFloor: "0",
    });
    const close = await createUnit(a.owner.browser, p.id, {
      unitType: "BHK2",
      carpetAreaHundredths: 80_000,
      parkingSlots: 0,
    }); // ₹80L + GST = ₹84L
    await createUnit(a.owner.browser, p.id, {
      unitType: "BHK4",
      carpetAreaHundredths: 200_000,
      parkingSlots: 0,
    }); // far over budget
    const c = await createContact(a.owner.browser);
    const e = expectStatus(
      await a.owner.browser.post(api("/crm/enquiries"), {
        contactId: c.id,
        purpose: "BUY_SELF_USE",
        requirement: { budgetMaxMinor: "900000000", unitTypes: ["BHK2"], cities: ["Nashik"] },
      }),
      201,
    );
    const matches = expectStatus(
      await a.owner.browser.get(api(`/crm/enquiries/${e.id}/matches`)),
      200,
    );
    expect(matches[0]).toMatchObject({ kind: "UNIT", id: close.id, priceMinor: "840000000" });
    expect(matches.find((m: { unitType: string }) => m.unitType === "BHK4")).toBeUndefined();
  });
});

describe("deals, pipeline, visits and tasks", () => {
  it("moves through stages; LOST needs a reason; bulk actions need the right permission", async () => {
    const stages = await pipeline(a.owner.browser);
    expect(stages.map((s) => s.key)).toEqual([
      "NEW",
      "CONTACTED",
      "QUALIFIED",
      "SITE_VISIT_SCHEDULED",
      "SITE_VISIT_DONE",
      "NEGOTIATION",
      "BOOKED",
      "AGREEMENT_SIGNED",
      "REGISTERED",
      "WON",
      "LOST",
    ]);
    const c = await createContact(a.agent1.browser);
    const co = await createContact(a.agent1.browser);
    const d = await createDeal(a.agent1.browser, c.id, {
      contactIds: [c.id, co.id],
      valueMinor: "850000000",
    });
    const got = expectStatus(await a.agent1.browser.get(api(`/crm/deals/${d.id}`)), 200);
    expect(got.contacts).toEqual([
      { id: c.id, name: expect.any(String), isMain: true },
      { id: co.id, name: expect.any(String), isMain: false },
    ]);
    expect(got.stageId).toBe(stages[0]!.id);
    const lost = stages.find((s) => s.key === "LOST")!;
    expect(
      errorCode(await a.agent1.browser.patch(api(`/crm/deals/${d.id}`), { stageId: lost.id })),
    ).toBe("VALIDATION_FAILED");
    const qualified = stages.find((s) => s.key === "QUALIFIED")!;
    const moved = expectStatus(
      await a.agent1.browser.patch(api(`/crm/deals/${d.id}`), { stageId: qualified.id }),
      200,
    );
    expect(moved.probability).toBe(20);
    const timeline = expectStatus(
      await a.agent1.browser.get(api(`/crm/deals/${d.id}/timeline`)),
      200,
    );
    expect(timeline[0].type).toBe("STAGE_CHANGE");
    const d2 = await createDeal(a.agent1.browser, c.id);
    expect(
      errorCode(
        await a.agent1.browser.post(api("/crm/deals/bulk"), {
          dealIds: [d.id, d2.id],
          action: "ASSIGN",
          ownerUserId: a.agent2.user.id,
          reason: "leave",
        }),
      ),
    ).toBe("FORBIDDEN");
    const bulk = expectStatus(
      await a.agent1.browser.post(api("/crm/deals/bulk"), {
        dealIds: [d.id, d2.id],
        action: "ADD_TAG",
        tag: "hot",
      }),
      200,
    );
    expect(bulk.updated).toBe(2);
    // An id the person cannot see makes the whole bulk action fail.
    const hidden = await createDeal(a.agent2.browser, (await createContact(a.agent2.browser)).id);
    expect(
      (
        await a.agent1.browser.post(api("/crm/deals/bulk"), {
          dealIds: [d.id, hidden.id],
          action: "ADD_TAG",
          tag: "x",
        })
      ).statusCode,
    ).toBe(404);
    const list = expectStatus(
      await a.agent1.browser.get(api(`/crm/deals?stageId=${qualified.id}`)),
      200,
    );
    expect(list.items.map((x: { id: string }) => x.id)).toEqual([d.id]);
    expect((await b.owner.browser.get(api(`/crm/deals/${d.id}`))).statusCode).toBe(404);
    expect(
      (await b.owner.browser.patch(api(`/crm/deals/${d.id}`), { title: "x" })).statusCode,
    ).toBe(404);
    // Saved views belong to one person.
    const view = expectStatus(
      await a.agent1.browser.post(api("/crm/saved-views"), {
        entity: "DEALS",
        name: "Hot",
        filters: { stageId: qualified.id },
      }),
      201,
    );
    expect(expectStatus(await a.agent2.browser.get(api("/crm/saved-views")), 200)).toEqual([]);
    expect((await a.agent2.browser.delete(api(`/crm/saved-views/${view.id}`))).statusCode).toBe(
      404,
    );
  });

  it("schedules, reschedules and completes site visits with feedback", async () => {
    const p = await createProject(a.owner.browser);
    const c = await createContact(a.agent1.browser);
    const d = await createDeal(a.agent1.browser, c.id);
    const when = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const v = expectStatus(
      await a.agent1.browser.post(api("/crm/site-visits"), {
        contactId: c.id,
        dealId: d.id,
        projectId: p.id,
        scheduledAt: when,
        hostUserId: a.manager.user.id,
      }),
      201,
    );
    const later = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const r = expectStatus(
      await a.agent1.browser.post(api(`/crm/site-visits/${v.id}`), {
        action: "RESCHEDULE",
        scheduledAt: later,
      }),
      200,
    );
    expect(r.rescheduleCount).toBe(1);
    const done = expectStatus(
      await a.agent1.browser.post(api(`/crm/site-visits/${v.id}`), {
        action: "DONE",
        feedback: "Liked the east-facing 2BHK",
      }),
      200,
    );
    expect(done.status).toBe("DONE");
    expect(
      errorCode(
        await a.agent1.browser.post(api(`/crm/site-visits/${v.id}`), { action: "NO_SHOW" }),
      ),
    ).toBe("CONFLICT");
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining([
        "site_visit.scheduled",
        "site_visit.rescheduled",
        "site_visit.completed",
      ]),
    );
    expect(
      (await a.agent2.browser.post(api(`/crm/site-visits/${v.id}`), { action: "CANCEL" }))
        .statusCode,
    ).toBe(404);
  });

  it("my tasks today: due today or overdue, mine only", async () => {
    const c = await createContact(a.agent1.browser);
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const t1 = expectStatus(
      await a.agent1.browser.post(api("/crm/tasks"), {
        title: "Call back",
        contactId: c.id,
        dueDate: today,
      }),
      201,
    );
    expectStatus(
      await a.agent1.browser.post(api("/crm/tasks"), {
        title: "Later",
        contactId: c.id,
        dueDate: "2099-01-01",
      }),
      201,
    );
    expect(
      errorCode(
        await a.agent1.browser.post(api("/crm/tasks"), {
          title: "For you",
          dueDate: today,
          ownerUserId: a.agent2.user.id,
        }),
      ),
    ).toBe("FORBIDDEN");
    const mine = expectStatus(await a.agent1.browser.get(api("/crm/tasks")), 200);
    expect(mine.map((x: { id: string }) => x.id)).toContain(t1.id);
    expect(mine.map((x: { title: string }) => x.title)).not.toContain("Later");
    expect(
      expectStatus(await a.agent2.browser.get(api("/crm/tasks")), 200).map(
        (x: { id: string }) => x.id,
      ),
    ).not.toContain(t1.id);
    expectStatus(await a.agent1.browser.post(api(`/crm/tasks/${t1.id}/done`)), 200);
    expect(
      expectStatus(await a.agent1.browser.get(api("/crm/tasks")), 200).map(
        (x: { id: string }) => x.id,
      ),
    ).not.toContain(t1.id);
  });
});

describe("holds and bookings", () => {
  async function bookable() {
    const p = await createProject(a.owner.browser);
    await createPriceList(a.owner.browser, p.id);
    const u = await createUnit(a.owner.browser, p.id);
    const plan = expectStatus(
      await a.owner.browser.post(api(`/crm/projects/${p.id}/payment-plans`), {
        name: "10:90",
        kind: "TIME_LINKED",
        milestones: [
          { name: { en: "Booking" }, percentBps: 1000, dueRule: "ON_BOOKING" },
          {
            name: { en: "Possession" },
            percentBps: 9000,
            dueRule: "DAYS_AFTER_BOOKING",
            dueDays: 365,
          },
        ],
      }),
      201,
    );
    return { p, u, plan };
  }

  it("a hold blocks other deals and ends by itself when time is up", async () => {
    const { u } = await bookable();
    const c = await createContact(a.agent1.browser);
    const d = await createDeal(a.agent1.browser, c.id, { unitId: u.id });
    const h = expectStatus(
      await a.agent1.browser.post(api("/crm/holds"), { unitId: u.id, dealId: d.id }),
      201,
    );
    const hours = (new Date(h.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);
    expect(errorCode(await a.agent2.browser.post(api("/crm/holds"), { unitId: u.id }))).toBe(
      "UNIT_NOT_AVAILABLE",
    );
    expect(expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}`)), 200).status).toBe(
      "ON_HOLD",
    );
    // Time passes...
    await t.db.withOrg(a.orgId, (tx) =>
      tx.hold.update({ where: { id: h.id }, data: { expiresAt: new Date(Date.now() - 1000) } }),
    );
    expect(await t.db.withOrg(a.orgId, (tx) => expireHold(tx, a.orgId, h.id))).toBe(true);
    expect(await t.db.withOrg(a.orgId, (tx) => expireHold(tx, a.orgId, h.id))).toBe(false); // twice: no harm
    expect(expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}`)), 200).status).toBe(
      "AVAILABLE",
    );
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["hold.created", "hold.expired"]),
    );
    // A released hold frees the unit too.
    const h2 = expectStatus(
      await a.agent1.browser.post(api("/crm/holds"), { unitId: u.id, dealId: d.id, hours: 2 }),
      201,
    );
    expectStatus(await a.agent1.browser.post(api(`/crm/holds/${h2.id}/release`)), 200);
    expect(expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}`)), 200).status).toBe(
      "AVAILABLE",
    );
    expect(errorCode(await a.viewer.browser.post(api("/crm/holds"), { unitId: u.id }))).toBe(
      "FORBIDDEN",
    );
  });

  it("books with a frozen cost sheet and schedule; cancellation frees the unit", async () => {
    const { u, plan } = await bookable();
    const c = await createContact(a.agent1.browser);
    const co = await createContact(a.agent1.browser);
    const d = await createDeal(a.agent1.browser, c.id, { contactIds: [c.id, co.id], unitId: u.id });
    expectStatus(
      await a.agent1.browser.post(api("/crm/holds"), { unitId: u.id, dealId: d.id }),
      201,
    );
    const bk = expectStatus(
      await a.agent1.browser.post(api("/crm/bookings"), {
        dealId: d.id,
        bookingDate: "2026-12-10",
        bookingAmountMinor: "50000000",
        paymentPlanId: plan.id,
      }),
      201,
    );
    expect(bk.reference).toMatch(/^BK-\d{4}$/);
    expect(bk.costSheet.totalMinor).toBe("980700000");
    expect(bk.costSheet.gstMinor).toBe("46700000");
    expect(bk.paymentSchedule).toHaveLength(2);
    expect(bk.paymentSchedule[0]).toMatchObject({ amountMinor: "98070000", dueDate: "2026-12-10" });
    expect(bk.paymentSchedule[1]).toMatchObject({
      amountMinor: "882630000",
      dueDate: "2027-12-10",
    });
    expect(bk.applicantContactIds).toEqual([c.id, co.id]);
    expect(expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}`)), 200).status).toBe(
      "BOOKED",
    );
    const deal = expectStatus(await a.agent1.browser.get(api(`/crm/deals/${d.id}`)), 200);
    expect(deal.activeBookingId).toBe(bk.id);
    expect(deal.activeHoldId).toBeNull();
    // A new price list does not change the frozen booking.
    await createPriceList(
      a.owner.browser,
      u.id === "" ? "" : (await a.owner.browser.get(api(`/crm/units/${u.id}`))).json().projectId,
      { baseRateMinorPerSqft: "2000000" },
    );
    expect(
      expectStatus(await a.agent1.browser.get(api(`/crm/bookings/${bk.id}`)), 200).costSheet
        .totalMinor,
    ).toBe("980700000");
    expect(
      errorCode(
        await a.agent1.browser.post(api(`/crm/bookings/${bk.id}/cancel`), {
          reason: "Loan rejected",
          cancelledOn: "2026-12-20",
        }),
      ),
    ).toBe("FORBIDDEN");
    const cancelled = expectStatus(
      await a.manager.browser.post(api(`/crm/bookings/${bk.id}/cancel`), {
        reason: "Loan rejected",
        refundMinor: "45000000",
        cancelledOn: "2026-12-20",
        unitStatusAfter: "NOT_FOR_SALE",
      }),
      200,
    );
    expect(cancelled).toMatchObject({
      status: "CANCELLED",
      refundMinor: "45000000",
      cancelledOn: "2026-12-20",
    });
    expect(expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}`)), 200).status).toBe(
      "NOT_FOR_SALE",
    );
    expect(
      errorCode(
        await a.manager.browser.post(api(`/crm/bookings/${bk.id}/cancel`), {
          reason: "again",
          cancelledOn: "2026-12-21",
        }),
      ),
    ).toBe("CONFLICT");
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["booking.created", "booking.cancelled", "unit.status_changed"]),
    );
    expect((await b.owner.browser.get(api(`/crm/bookings/${bk.id}`))).statusCode).toBe(404);
  });

  it("double booking is impossible: 20 parallel attempts, exactly one wins", async () => {
    const { u } = await bookable();
    const deals = [];
    for (let i = 0; i < 20; i++) {
      const c = await createContact(a.owner.browser);
      deals.push(await createDeal(a.owner.browser, c.id));
    }
    const results = await Promise.all(
      deals.map((d) =>
        a.owner.browser.post(api("/crm/bookings"), {
          dealId: d.id,
          unitId: u.id,
          bookingDate: "2026-12-10",
          bookingAmountMinor: "10000000",
        }),
      ),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(
      results
        .filter((r) => r.statusCode !== 201)
        .map(errorCode)
        .every((c) => c === "UNIT_ALREADY_BOOKED"),
    ).toBe(true);
    const active = await t.db.withOrg(a.orgId, (tx) =>
      tx.booking.count({ where: { unitId: u.id, status: "ACTIVE" } }),
    );
    expect(active).toBe(1);
  });
});
