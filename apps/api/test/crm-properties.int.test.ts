import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processImportJob } from "@eigen/db";
import { api, errorCode, eventTypes, type IntApp, intApp } from "./int-helpers.ts";
import {
  createPriceList,
  createProject,
  createUnit,
  crmCompany,
  expectStatus,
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

describe("projects, towers and units", () => {
  it("creates a project with a multilingual description; viewers and agents may only look", async () => {
    const p = await createProject(a.owner.browser, {
      description: { en: "Near the metro", hi: "मेट्रो के पास" },
      amenities: ["Gym", "Pool"],
      possessionDate: "2028-03-31",
    });
    const got = expectStatus(await a.agent1.browser.get(api(`/crm/projects/${p.id}`)), 200);
    expect(got.description).toEqual({ en: "Near the metro", hi: "मेट्रो के पास" });
    expect(got.possessionDate).toBe("2028-03-31");
    expect(
      errorCode(await a.agent1.browser.post(api("/crm/projects"), { name: "X", city: "Pune" })),
    ).toBe("FORBIDDEN");
    expect(
      errorCode(await a.viewer.browser.post(api("/crm/projects"), { name: "X", city: "Pune" })),
    ).toBe("FORBIDDEN");
    expect(await eventTypes({ organizationId: a.orgId })).toContain("project.created");
  });

  it("a represented project needs mandate dates; end cannot be before start", async () => {
    const r1 = await a.owner.browser.post(api("/crm/projects"), {
      name: "Rep",
      city: "Pune",
      relationship: "REPRESENTED",
    });
    expect(errorCode(r1)).toBe("VALIDATION_FAILED");
    const r2 = await a.owner.browser.post(api("/crm/projects"), {
      name: "Rep",
      city: "Pune",
      relationship: "REPRESENTED",
      mandateStart: "2026-06-01",
      mandateEnd: "2026-01-01",
    });
    expect(errorCode(r2)).toBe("VALIDATION_FAILED");
    expectStatus(
      await a.owner.browser.post(api("/crm/projects"), {
        name: "Rep",
        city: "Pune",
        relationship: "REPRESENTED",
        mandateStart: "2026-01-01",
        mandateEnd: "2026-12-31",
        commissionTerms: "2% of basic price",
      }),
      201,
    );
  });

  it("another company gets 404 for every project, tower and unit route", async () => {
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id);
    const other = b.owner.browser;
    for (const url of [
      `/crm/projects/${p.id}`,
      `/crm/projects/${p.id}/towers`,
      `/crm/units/${u.id}`,
      `/crm/units/${u.id}/price`,
      `/crm/projects/${p.id}/price-lists`,
    ]) {
      expect((await other.get(api(url))).statusCode).toBe(404);
    }
    expect(
      (
        await other.post(api(`/crm/projects/${p.id}/units`), {
          unitNumber: "1",
          unitType: "BHK1",
          carpetAreaHundredths: 100,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await other.put(api(`/crm/units/${u.id}/price-override`), {
          priceMinor: "1",
          reason: "test",
        })
      ).statusCode,
    ).toBe(404);
    const list = expectStatus(await other.get(api(`/crm/units?projectId=${p.id}`)), 200);
    expect(list.total).toBe(0);
  });

  it("unit numbers are unique per tower; towers must belong to the project", async () => {
    const p = await createProject(a.owner.browser);
    const p2 = await createProject(a.owner.browser);
    const tower = expectStatus(
      await a.owner.browser.post(api(`/crm/projects/${p.id}/towers`), { name: "A", floors: 20 }),
      201,
    );
    const t2 = expectStatus(
      await a.owner.browser.post(api(`/crm/projects/${p2.id}/towers`), { name: "B" }),
      201,
    );
    await createUnit(a.owner.browser, p.id, { towerId: tower.id, unitNumber: "1201" });
    const dup = await a.owner.browser.post(api(`/crm/projects/${p.id}/units`), {
      towerId: tower.id,
      unitNumber: "1201",
      unitType: "BHK2",
      carpetAreaHundredths: 100,
    });
    expect(errorCode(dup)).toBe("CONFLICT");
    const wrongTower = await a.owner.browser.post(api(`/crm/projects/${p.id}/units`), {
      towerId: t2.id,
      unitNumber: "9",
      unitType: "BHK2",
      carpetAreaHundredths: 100,
    });
    expect(wrongTower.statusCode).toBe(404);
    const units = expectStatus(
      await a.agent1.browser.get(api(`/crm/units?projectId=${p.id}`)),
      200,
    );
    expect(units.items[0]).toMatchObject({
      towerName: "A",
      unitNumber: "1201",
      status: "AVAILABLE",
    });
  });

  it("manual status changes respect the current status and the version", async () => {
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id);
    const stale = await a.owner.browser.post(api(`/crm/units/${u.id}/status`), {
      status: "NOT_FOR_SALE",
      version: u.version + 5,
    });
    expect(errorCode(stale)).toBe("VERSION_CONFLICT");
    const ok = expectStatus(
      await a.owner.browser.post(api(`/crm/units/${u.id}/status`), {
        status: "NOT_FOR_SALE",
        version: u.version,
      }),
      200,
    );
    expect(ok.status).toBe("NOT_FOR_SALE");
    const sold = await a.owner.browser.post(api(`/crm/units/${u.id}/status`), {
      status: "SOLD",
      version: ok.version,
    });
    expect(errorCode(sold)).toBe("UNIT_NOT_AVAILABLE");
    expect(await eventTypes({ organizationId: a.orgId })).toContain("unit.status_changed");
  });
});

describe("price lists and the cost sheet", () => {
  it("calculates basic, floor rise, PLC, parking, other charges and GST separately", async () => {
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id, {
      floor: 5,
      carpetAreaHundredths: 85_000,
      facing: "EAST",
      parkingSlots: 1,
    });
    expect(errorCode(await a.owner.browser.get(api(`/crm/units/${u.id}/price`)))).toBe(
      "PRICE_LIST_MISSING",
    );
    await createPriceList(a.owner.browser, p.id);
    const price = expectStatus(await a.agent1.browser.get(api(`/crm/units/${u.id}/price`)), 200);
    const line = (k: string) =>
      price.costSheet.lines.find((l: { kind: string }) => l.kind === k)?.amountMinor;
    // 850 sq ft x ₹10,000 = ₹85,00,000
    expect(line("BASIC")).toBe("850000000");
    // floors above 1: 4 x ₹50 x 850 = ₹1,70,000
    expect(line("FLOOR_RISE")).toBe("17000000");
    // east PLC ₹200 x 850 = ₹1,70,000
    expect(line("PLC")).toBe("17000000");
    expect(line("PARKING")).toBe("30000000");
    expect(line("OTHER")).toBe("20000000");
    expect(price.costSheet.subtotalMinor).toBe("934000000");
    expect(price.costSheet.gstMinor).toBe("46700000");
    expect(price.costSheet.totalMinor).toBe("980700000");
    expect(price.priceListVersion).toBe(1);
  });

  it("new versions are kept; the newest effective one applies; future ones wait", async () => {
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id, {
      floor: 0,
      facing: null,
      parkingSlots: 0,
      carpetAreaHundredths: 100_000,
    });
    await createPriceList(a.owner.browser, p.id, { otherCharges: [] });
    await createPriceList(a.owner.browser, p.id, {
      baseRateMinorPerSqft: "1100000",
      otherCharges: [],
    });
    const future = await createPriceList(a.owner.browser, p.id, {
      effectiveFrom: "2099-01-01",
      baseRateMinorPerSqft: "9900000",
    });
    expect(future.version).toBe(3);
    const price = expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}/price`)), 200);
    expect(price.priceListVersion).toBe(2);
    expect(price.costSheet.subtotalMinor).toBe("1100000000"); // 1,000 sq ft x ₹11,000
    const lists = expectStatus(
      await a.owner.browser.get(api(`/crm/projects/${p.id}/price-lists`)),
      200,
    );
    expect(lists.map((l: { version: number }) => l.version)).toEqual([3, 2, 1]);
    expect(
      errorCode(
        await a.agent1.browser.post(api(`/crm/projects/${p.id}/price-lists`), {
          effectiveFrom: "2026-01-01",
          baseRateMinorPerSqft: "1",
        }),
      ),
    ).toBe("FORBIDDEN");
  });

  it("a typed price overrides the list, needs a reason and is audited", async () => {
    const p = await createProject(a.owner.browser);
    const u = await createUnit(a.owner.browser, p.id);
    await createPriceList(a.owner.browser, p.id);
    expect(
      errorCode(
        await a.owner.browser.put(api(`/crm/units/${u.id}/price-override`), {
          priceMinor: "750000000",
        }),
      ),
    ).toBe("VALIDATION_FAILED");
    expectStatus(
      await a.owner.browser.put(api(`/crm/units/${u.id}/price-override`), {
        priceMinor: "750000000",
        reason: "Festive offer approved by director",
      }),
      200,
    );
    const price = expectStatus(await a.owner.browser.get(api(`/crm/units/${u.id}/price`)), 200);
    expect(price.overridden).toBe(true);
    expect(price.costSheet.subtotalMinor).toBe("750000000");
    expect(price.costSheet.gstMinor).toBe("37500000");
    expect(await eventTypes({ organizationId: a.orgId })).toContain("unit.price_overridden");
    expect(
      errorCode(
        await a.manager.browser.put(api(`/crm/units/${u.id}/price-override`), {
          priceMinor: "1",
          reason: "nope",
        }),
      ),
    ).toBe("FORBIDDEN");
  });
});

describe("payment plans", () => {
  const milestones = (percents: number[]) =>
    percents.map((p, i) => ({
      name: { en: `Milestone ${i + 1}`, hi: `चरण ${i + 1}` },
      percentBps: p,
      dueRule: i === 0 ? "ON_BOOKING" : "DAYS_AFTER_BOOKING",
      dueDays: i === 0 ? null : 30 * i,
    }));

  it("milestones must add up to exactly 100%", async () => {
    const p = await createProject(a.owner.browser);
    const bad = await a.owner.browser.post(api(`/crm/projects/${p.id}/payment-plans`), {
      name: "CLP",
      kind: "CONSTRUCTION_LINKED",
      milestones: milestones([1000, 8999]),
    });
    expect(errorCode(bad)).toBe("PAYMENT_PLAN_INVALID");
    expect(bad.json().error.details.problems).toContain("TOTAL_NOT_100");
    const stage = await a.owner.browser.post(api(`/crm/projects/${p.id}/payment-plans`), {
      name: "CLP",
      kind: "CONSTRUCTION_LINKED",
      milestones: [{ name: { en: "Slab" }, percentBps: 10_000, dueRule: "ON_CONSTRUCTION_STAGE" }],
    });
    expect(stage.json().error.details.problems).toContain("STAGE_MISSING");
    const ok = expectStatus(
      await a.owner.browser.post(api(`/crm/projects/${p.id}/payment-plans`), {
        name: "TLP",
        kind: "TIME_LINKED",
        milestones: milestones([1000, 4000, 5000]),
      }),
      201,
    );
    expect(ok.milestones.map((m: { percentBps: number }) => m.percentBps)).toEqual([
      1000, 4000, 5000,
    ]);
    const changed = expectStatus(
      await a.owner.browser.put(api(`/crm/payment-plans/${ok.id}`), {
        name: "TLP 2",
        kind: "TIME_LINKED",
        milestones: milestones([2000, 8000]),
      }),
      200,
    );
    expect(changed.milestones).toHaveLength(2);
    expect(
      (
        await b.owner.browser.put(api(`/crm/payment-plans/${ok.id}`), {
          name: "x",
          kind: "TIME_LINKED",
          milestones: milestones([10000]),
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe("listings and media", () => {
  it("resale needs an asking price, rent needs a monthly rent", async () => {
    const r = await a.owner.browser.post(api("/crm/listings"), {
      kind: "RENT",
      title: "2BHK Baner",
      city: "Pune",
      unitType: "BHK2",
    });
    expect(errorCode(r)).toBe("VALIDATION_FAILED");
    const l = expectStatus(
      await a.owner.browser.post(api("/crm/listings"), {
        kind: "RENT",
        title: "2BHK Baner",
        city: "Pune",
        unitType: "BHK2",
        monthlyRentMinor: "3500000",
        depositMinor: "10500000",
        furnishing: "SEMI_FURNISHED",
        availableFrom: "2027-01-01",
      }),
      201,
    );
    expect(l).toMatchObject({ monthlyRentMinor: "3500000", availableFrom: "2027-01-01" });
    expect((await b.owner.browser.get(api(`/crm/listings/${l.id}`))).statusCode).toBe(404);
  });

  it("uploads a brochure and lets members download it; other companies cannot", async () => {
    const p = await createProject(a.owner.browser);
    const pdf = Buffer.from("%PDF-1.4 fake brochure");
    const up = await upload(
      a.owner.browser,
      api(`/crm/projects/${p.id}/media?kind=BROCHURE&locale=hi`),
      { name: "brochure.pdf", type: "application/pdf", content: pdf },
    );
    const f = expectStatus(up, 201);
    expect(f).toMatchObject({ kind: "BROCHURE", locale: "hi", fileName: "brochure.pdf" });
    const list = expectStatus(await a.agent1.browser.get(api(`/crm/projects/${p.id}/media`)), 200);
    expect(list).toHaveLength(1);
    const dl = await a.agent1.browser.get(api(`/crm/media/${f.id}`));
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.equals(pdf)).toBe(true);
    expect((await b.owner.browser.get(api(`/crm/media/${f.id}`))).statusCode).toBe(404);
    const exe = await upload(a.owner.browser, api(`/crm/projects/${p.id}/media`), {
      name: "x.exe",
      type: "application/x-msdownload",
      content: "MZ",
    });
    expect(errorCode(exe)).toBe("VALIDATION_FAILED");
  });
});

describe("bulk unit upload (CSV)", () => {
  const csv = [
    "Wing,Flat No,Floor,Configuration,Carpet Area,Facing,Parking",
    "A,101,1,2 BHK,850.50,East,1",
    "A,102,1,3BHK,1100,NE,2",
    "B,201,2,studio,400,,0",
    "B,202,2,9 rooms,500,,0",
    "B,203,x,2BHK,500,,0",
    "A,101,1,2BHK,850,,1",
  ].join("\n");

  it("previews with a suggested mapping, reports errors, saves nothing until confirmed", async () => {
    const p = await createProject(a.owner.browser);
    const up = await upload(a.owner.browser, api(`/crm/imports?kind=UNITS&projectId=${p.id}`), {
      name: "units.csv",
      type: "text/csv",
      content: csv,
    });
    const preview = expectStatus(up, 201);
    expect(preview.headers).toEqual([
      "Wing",
      "Flat No",
      "Floor",
      "Configuration",
      "Carpet Area",
      "Facing",
      "Parking",
    ]);
    expect(preview.suggestedMapping).toMatchObject({
      tower: "Wing",
      unitNumber: "Flat No",
      floor: "Floor",
      unitType: "Configuration",
      carpetAreaSqft: "Carpet Area",
      facing: "Facing",
      parkingSlots: "Parking",
    });
    expect(preview.sampleRows).toHaveLength(6);

    const missing = await a.owner.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
      mapping: { unitNumber: "Flat No" },
    });
    expect(errorCode(missing)).toBe("IMPORT_INVALID");

    const dry = expectStatus(
      await a.owner.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
        mapping: preview.suggestedMapping,
        dryRun: true,
      }),
      200,
    );
    expect(dry.status).toBe("PREVIEW");
    expect(dry.createdCount).toBe(3);
    expect(dry.errors).toEqual([
      { row: 5, error: "UNIT_TYPE_INVALID", field: "unitType" },
      { row: 6, error: "FLOOR_INVALID", field: "floor" },
      { row: 7, error: "DUPLICATE_IN_FILE", field: "unitNumber" },
    ]);
    const report = await a.owner.browser.get(api(`/crm/imports/${preview.job.id}/errors.csv`));
    expect(report.body).toContain("row,field,problem");
    expect(report.body).toContain("5,unitType,UNIT_TYPE_INVALID");
    // Nothing saved yet.
    expect(
      expectStatus(await a.owner.browser.get(api(`/crm/units?projectId=${p.id}`)), 200).total,
    ).toBe(0);

    const queued = expectStatus(
      await a.owner.browser.post(api(`/crm/imports/${preview.job.id}/confirm`), {
        mapping: preview.suggestedMapping,
      }),
      200,
    );
    expect(queued.status).toBe("QUEUED");
    expect(await eventTypes({ organizationId: a.orgId })).toContain("import.confirmed");
    // The worker runs it (twice here: the second run finds nothing to do).
    expect(await processImportJob(t.db, a.orgId, preview.job.id)).toBe(true);
    expect(await processImportJob(t.db, a.orgId, preview.job.id)).toBe(false);
    const done = expectStatus(
      await a.owner.browser.get(api(`/crm/imports/${preview.job.id}`)),
      200,
    );
    expect(done).toMatchObject({
      status: "DONE",
      createdCount: 3,
      failedCount: 3,
      processedRows: 6,
    });
    const units = expectStatus(await a.owner.browser.get(api(`/crm/units?projectId=${p.id}`)), 200);
    expect(
      units.items
        .map((u: { towerName: string; unitNumber: string }) => `${u.towerName}-${u.unitNumber}`)
        .sort(),
    ).toEqual(["A-101", "A-102", "B-201"]);
    expect(
      units.items.find((u: { unitNumber: string }) => u.unitNumber === "101").carpetAreaHundredths,
    ).toBe(85_050);
    const towers = expectStatus(
      await a.owner.browser.get(api(`/crm/projects/${p.id}/towers`)),
      200,
    );
    expect(towers.map((x: { name: string }) => x.name)).toEqual(["A", "B"]);
    expect(await eventTypes({ organizationId: a.orgId })).toEqual(
      expect.arrayContaining(["import.completed", "units.imported"]),
    );
  });

  it("agents cannot import units; other companies cannot see the job", async () => {
    const p = await createProject(a.owner.browser);
    expect(
      errorCode(
        await upload(a.agent1.browser, api(`/crm/imports?kind=UNITS&projectId=${p.id}`), {
          name: "u.csv",
          type: "text/csv",
          content: csv,
        }),
      ),
    ).toBe("FORBIDDEN");
    const preview = expectStatus(
      await upload(a.owner.browser, api(`/crm/imports?kind=UNITS&projectId=${p.id}`), {
        name: "u.csv",
        type: "text/csv",
        content: csv,
      }),
      201,
    );
    expect((await b.owner.browser.get(api(`/crm/imports/${preview.job.id}`))).statusCode).toBe(404);
  });
});
