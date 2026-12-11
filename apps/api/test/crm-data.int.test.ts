import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processImportJob } from "@eigen/db";
import { api, errorCode, eventTypes, type IntApp, intApp } from "./int-helpers.ts";
import {
  createContact,
  createDeal,
  createProject,
  createUnit,
  crmCompany,
  expectStatus,
  fakePhone,
  upload,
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

async function importContacts(csv: string, body: Record<string, unknown>, kind = "CONTACTS") {
  const preview = expectStatus(
    await upload(a.manager.browser, api(`/crm/imports?kind=${kind}`), {
      name: "people.csv",
      type: "text/csv",
      content: csv,
    }),
    201,
  );
  const job = expectStatus(
    await a.manager.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
      mapping: preview.suggestedMapping,
      ...body,
    }),
    200,
  );
  if (job.status === "QUEUED") await processImportJob(t.db, a.orgId, job.id);
  return expectStatus(await a.manager.browser.get(api(`/crm/imports/${job.id}`)), 200);
}

describe("contact and enquiry import", () => {
  it("handles duplicates by mode: skip, fill empty, create new", async () => {
    const existing = await createContact(a.manager.browser, { name: "Existing Person" });
    const csv = (city: string) => {
      const n = Math.random().toString(36).slice(2, 8);
      return [
        "Name,Mobile,Email,City,Tags",
        `Existing Person,${existing.primaryPhone},existing@example.com,${city},import`,
        `New Person ${n},${fakePhone()},new.${n}@example.com,Pune,import`,
      ].join("\n");
    };
    const skip = await importContacts(csv("Nagpur"), { duplicateMode: "SKIP" });
    expect(skip).toMatchObject({
      status: "DONE",
      createdCount: 1,
      skippedCount: 1,
      failedCount: 0,
    });
    const fill = await importContacts(csv("Nagpur"), {
      duplicateMode: "FILL_EMPTY",
    });
    expect(fill).toMatchObject({ createdCount: 1, updatedCount: 1 });
    const filled = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts/${existing.id}`)),
      200,
    );
    expect(filled.city).toBe("Nagpur");
    expect(filled.emails.map((e: { email: string }) => e.email)).toEqual(["existing@example.com"]);
    expect(filled.tags).toEqual(["import"]);
    // Filling never overwrites: a second file with another city leaves Nagpur.
    await importContacts(csv("Indore"), { duplicateMode: "FILL_EMPTY" });
    expect(
      expectStatus(await a.manager.browser.get(api(`/crm/contacts/${existing.id}`)), 200).city,
    ).toBe("Nagpur");
    // Create new cannot duplicate a phone (unique per company): reported in the error file.
    const createNew = await importContacts(csv("Pune"), {
      duplicateMode: "CREATE_NEW",
    });
    expect(createNew.errors).toEqual([{ row: 2, error: "PHONE_EXISTS", field: "phone" }]);
    expect(createNew.createdCount).toBe(1);
  });

  it("a consent column needs evidence, and records consent per channel", async () => {
    const phone = fakePhone();
    const csv = [
      "Name,Mobile,Consent",
      `Consent Person,${phone},marketing`,
      `Bad Consent,${fakePhone()},maybe`,
    ].join("\n");
    const preview = expectStatus(
      await upload(a.manager.browser, api("/crm/imports?kind=CONTACTS"), {
        name: "c.csv",
        type: "text/csv",
        content: csv,
      }),
      201,
    );
    const noEvidence = await a.manager.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
      mapping: preview.suggestedMapping,
    });
    expect(errorCode(noEvidence)).toBe("IMPORT_INVALID");
    expect(noEvidence.json().error.details.problems).toContain("CONSENT_EVIDENCE_MISSING");
    const job = expectStatus(
      await a.manager.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
        mapping: preview.suggestedMapping,
        consentEvidence: "Expo 2026 sign-up sheet, page 3",
      }),
      200,
    );
    await processImportJob(t.db, a.orgId, job.id);
    const done = expectStatus(await a.manager.browser.get(api(`/crm/imports/${job.id}`)), 200);
    expect(done.errors).toEqual([{ row: 3, error: "CONSENT_INVALID", field: "consent" }]);
    const c = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
      200,
    ).items[0];
    const consents = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    );
    expect(consents).toHaveLength(8);
    expect(consents[0].evidence).toBe("Expo 2026 sign-up sheet, page 3");
  });

  it("a contact import can fill a campaign list audience, with consent evidence (Prompt 7)", async () => {
    const audience = expectStatus(
      await a.manager.browser.post(api("/audiences"), { name: "Expo visitors", kind: "LIST" }),
      201,
    );
    const existing = await createContact(a.manager.browser, { name: "Already Known" });
    const phone = fakePhone();
    const csv = [
      "Name,Mobile,Consent",
      `Already Known,${existing.primaryPhone},marketing`,
      `Expo Visitor,${phone},marketing`,
    ].join("\n");
    const file = { name: "expo.csv", type: "text/csv", content: csv };
    // Another company's audience is never found; units cannot go into an audience.
    const other = expectStatus(
      await b.manager.browser.post(api("/audiences"), { name: "Theirs", kind: "LIST" }),
      201,
    );
    expect(
      (
        await upload(
          a.manager.browser,
          api(`/crm/imports?kind=CONTACTS&audienceId=${other.id}`),
          file,
        )
      ).statusCode,
    ).toBe(404);
    const preview = expectStatus(
      await upload(
        a.manager.browser,
        api(`/crm/imports?kind=CONTACTS&audienceId=${audience.id}`),
        file,
      ),
      201,
    );
    expect(preview.job.audienceId).toBe(audience.id);
    const job = expectStatus(
      await a.manager.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
        mapping: preview.suggestedMapping,
        duplicateMode: "SKIP",
        consentEvidence: "Expo 2026 stall form, signed",
      }),
      200,
    );
    await processImportJob(t.db, a.orgId, job.id);
    const done = expectStatus(await a.manager.browser.get(api(`/crm/imports/${job.id}`)), 200);
    expect(done).toMatchObject({ status: "DONE", createdCount: 1, skippedCount: 1 });
    // Both people are in the list: the new one and the one that already existed.
    const listed = expectStatus(await a.manager.browser.get(api("/audiences")), 200).find(
      (x: { id: string }) => x.id === audience.id,
    );
    expect(listed.members).toBe(2);
    // The new contact's consent carries the evidence, exactly as in any import.
    const c = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
      200,
    ).items[0];
    const consents = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts/${c.id}/consents`)),
      200,
    );
    expect(consents[0].evidence).toBe("Expo 2026 stall form, signed");
  });

  it("imports enquiries with requirements in Indian amounts", async () => {
    const phone = fakePhone();
    const csv = [
      "Name,Mobile,Purpose,Budget Max,BHK,Locality",
      `Enquiry Person,${phone},buy,85 L,2 BHK; 3BHK,Baner; Aundh`,
    ].join("\n");
    const done = await importContacts(csv, {}, "ENQUIRIES");
    expect(done).toMatchObject({ createdCount: 1, failedCount: 0 });
    const c = expectStatus(
      await a.manager.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
      200,
    ).items[0];
    const e = expectStatus(
      await a.manager.browser.get(api(`/crm/enquiries?contactId=${c.id}`)),
      200,
    ).items[0];
    expect(e.requirement).toMatchObject({
      budgetMaxMinor: "850000000",
      unitTypes: ["BHK2", "BHK3"],
      localities: ["Baner", "Aundh"],
    });
    const history = expectStatus(
      await a.manager.browser.get(api(`/crm/enquiries/${e.id}/requirement-history`)),
      200,
    );
    expect(history[0].source).toBe("IMPORT");
  });

  it("a project column adds missing projects once and links each person's enquiry", async () => {
    const existing = await createProject(a.manager.browser);
    const tag = Math.random().toString(36).slice(2, 7);
    const [p1, p2, p3, p4] = [fakePhone(), fakePhone(), fakePhone(), fakePhone()];
    const already = await createContact(a.manager.browser, {
      name: "Has Enquiry",
      phones: [{ phone: p4 }],
    });
    expectStatus(
      await a.manager.browser.post(api("/crm/enquiries"), {
        contactId: already.id,
        purpose: "BUY_INVESTMENT",
      }),
      201,
    );
    const csv = [
      "Name,Mobile,Project",
      `Lead One,${p1},Lake View ${tag}`,
      `Lead Two,${p2},lake-view  ${tag.toUpperCase()}`,
      `Lead Three,${p3},Others`,
      `Has Enquiry,${p4},${existing.name.toUpperCase()}`,
    ].join("\n");
    const done = await importContacts(csv, { duplicateMode: "FILL_EMPTY" });
    expect(done).toMatchObject({ createdCount: 3, updatedCount: 1, failedCount: 0 });

    const projects = expectStatus(await a.manager.browser.get(api("/crm/projects")), 200) as {
      id: string;
      name: string;
      relationship: string;
    }[];
    const added = projects.filter((p) => p.name.toLowerCase().includes(`lake view ${tag}`));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ name: `Lake View ${tag}`, relationship: "REPRESENTED" });
    expect(projects.filter((p) => p.name === "Others")).toHaveLength(0);

    const enquiriesOf = async (phone: string) => {
      const c = expectStatus(
        await a.manager.browser.get(api(`/crm/contacts?q=${encodeURIComponent(phone)}`)),
        200,
      ).items[0];
      return expectStatus(await a.manager.browser.get(api(`/crm/enquiries?contactId=${c.id}`)), 200)
        .items as { projectIds: string[]; purpose: string; source: string }[];
    };
    for (const phone of [p1, p2]) {
      const [e, ...more] = await enquiriesOf(phone);
      expect(more).toHaveLength(0);
      expect(e).toMatchObject({ projectIds: [added[0]!.id], source: "IMPORT" });
    }
    expect(await enquiriesOf(p3)).toHaveLength(0);
    // An existing enquiry gains the project as an interest; no second enquiry is opened.
    const [kept, ...extra] = await enquiriesOf(p4);
    expect(extra).toHaveLength(0);
    expect(kept).toMatchObject({ purpose: "BUY_INVESTMENT", projectIds: [existing.id] });
    // Importing the same file again changes nothing.
    await importContacts(csv, { duplicateMode: "FILL_EMPTY" });
    expect((await enquiriesOf(p4))[0]!.projectIds).toEqual([existing.id]);
    expect(await enquiriesOf(p1)).toHaveLength(1);
  });

  it("agents and other companies cannot import or see imports", async () => {
    expect(
      errorCode(
        await upload(a.agent1.browser, api("/crm/imports?kind=CONTACTS"), {
          name: "c.csv",
          type: "text/csv",
          content: "Name,Mobile\nX,9000000000",
        }),
      ),
    ).toBe("FORBIDDEN");
    const preview = expectStatus(
      await upload(a.manager.browser, api("/crm/imports?kind=CONTACTS"), {
        name: "c.csv",
        type: "text/csv",
        content: `Name,Mobile\nX,${fakePhone()}`,
      }),
      201,
    );
    expect((await b.owner.browser.get(api(`/crm/imports/${preview.job.id}`))).statusCode).toBe(404);
    expect(
      (await b.owner.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), { mapping: {} }))
        .statusCode,
    ).toBe(404);
  });
});

describe("export, search and home counts", () => {
  it("masks phones without crm.export.full, respects scope and is audited", async () => {
    const c = await createContact(a.agent1.browser, { name: "Export Person" });
    const managerCsv = (await a.manager.browser.get(api("/crm/export?entity=CONTACTS"))).body;
    expect(managerCsv).toContain("Export Person");
    expect(managerCsv).not.toContain(c.primaryPhone);
    expect(managerCsv).toContain(`'+91******${c.primaryPhone.slice(-4)}`);
    const ownerCsv = (await a.owner.browser.get(api("/crm/export?entity=CONTACTS"))).body;
    expect(ownerCsv).toContain(c.primaryPhone.slice(1));
    // A team-scoped manager exports only their teams' records.
    expectStatus(
      await a.owner.browser.patch(api(`/crm/members/${a.manager.membershipId}/scope`), {
        managerScope: "TEAMS",
      }),
      200,
    );
    try {
      expect((await a.manager.browser.get(api("/crm/export?entity=CONTACTS"))).body).not.toContain(
        "Export Person",
      );
    } finally {
      expectStatus(
        await a.owner.browser.patch(api(`/crm/members/${a.manager.membershipId}/scope`), {
          managerScope: "COMPANY",
        }),
        200,
      );
    }
    expect((await a.owner.browser.get(api("/crm/export?entity=DEALS"))).statusCode).toBe(200);
    expect(errorCode(await a.viewer.browser.get(api("/crm/export?entity=CONTACTS")))).toBe(
      "FORBIDDEN",
    );
    expect(await eventTypes({ organizationId: a.orgId })).toContain("export.created");
    expect((await b.owner.browser.get(api("/crm/export?entity=CONTACTS"))).body).not.toContain(
      "Export Person",
    );
  });

  it("searches contacts, deals, units and listings within scope", async () => {
    const c = await createContact(a.agent1.browser, { name: "Searchable Sunita" });
    const d = await createDeal(a.agent1.browser, c.id, { title: "Sunita 3BHK deal" });
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id, { unitNumber: "7788" });
    const s = expectStatus(await a.agent1.browser.get(api("/crm/search?q=Sunita")), 200);
    expect(s.contacts.map((x: { id: string }) => x.id)).toContain(c.id);
    expect(s.deals.map((x: { id: string }) => x.id)).toContain(d.id);
    const byUnit = expectStatus(await a.agent1.browser.get(api("/crm/search?q=7788")), 200);
    expect(byUnit.units.map((x: { id: string }) => x.id)).toContain(u.id);
    const other = expectStatus(await a.agent2.browser.get(api("/crm/search?q=Sunita")), 200);
    expect(other.contacts).toEqual([]);
    expect(other.deals).toEqual([]);
    expect(
      expectStatus(await b.owner.browser.get(api("/crm/search?q=Sunita")), 200).contacts,
    ).toEqual([]);
  });

  it("home counts follow the person's scope", async () => {
    const before = expectStatus(await a.agent2.browser.get(api("/crm/home")), 200);
    await createContact(a.agent1.browser);
    const after = expectStatus(await a.agent2.browser.get(api("/crm/home")), 200);
    expect(after.contacts).toBe(before.contacts);
    const owner = expectStatus(await a.owner.browser.get(api("/crm/home")), 200);
    expect(owner.contacts).toBeGreaterThan(after.contacts);
    expect(owner.projects).toBeGreaterThan(0);
  });

  it("recent activity follows the scope and today's tasks never include overdue ones", async () => {
    const mine = await createContact(a.agent1.browser);
    const note = expectStatus(
      await a.agent1.browser.post(api("/crm/activities"), {
        type: "NOTE",
        contactId: mine.id,
        body: "Asked for a corner flat",
      }),
      201,
    ) as { id: string };
    type Home = {
      recentActivity: Array<{ id: string; contactName: string | null }>;
      tasksDueToday: number;
      myOverdueTasks: number;
      unassignedEnquiries: number;
    };
    const own = expectStatus(await a.agent1.browser.get(api("/crm/home")), 200) as Home;
    expect(own.recentActivity.find((r) => r.id === note.id)?.contactName).toBe(mine.name);
    const other = expectStatus(await a.agent2.browser.get(api("/crm/home")), 200) as Home;
    expect(other.recentActivity.some((r) => r.id === note.id)).toBe(false);
    // An agent cannot assign, so the unassigned count is not theirs to see.
    expect(other.unassignedEnquiries).toBe(0);

    const before = expectStatus(await a.agent1.browser.get(api("/crm/home")), 200) as Home;
    const yesterday = new Date(Date.now() - 86_400_000 + 5.5 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    expectStatus(
      await a.agent1.browser.post(api("/crm/tasks"), { title: "Call back", dueDate: yesterday }),
      201,
    );
    const after = expectStatus(await a.agent1.browser.get(api("/crm/home")), 200) as Home;
    expect(after.myOverdueTasks).toBe(before.myOverdueTasks + 1);
    expect(after.tasksDueToday).toBe(before.tasksDueToday);
  });
});
