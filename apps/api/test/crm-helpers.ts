/** Helpers for the CRM integration tests (fake data only: example.com, +91 90000 numbers). */
import { randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { fakePhone } from "@eigen/db/testing";
import { api, type Browser, companyWithOwner, type IntApp, member } from "./int-helpers.ts";

export { fakePhone };

/** A company with an owner, a manager, two agents and a viewer, all signed in. */
export async function crmCompany(t: IntApp, name = `CRM Test Realty ${randomUUID().slice(0, 6)}`) {
  const { owner, ownerBrowser, orgId } = await companyWithOwner(t, name);
  const manager = await member(t, orgId, "MANAGER");
  const agent1 = await member(t, orgId, "AGENT");
  const agent2 = await member(t, orgId, "AGENT");
  const viewer = await member(t, orgId, "VIEWER");
  return { orgId, owner: { user: owner, browser: ownerBrowser }, manager, agent1, agent2, viewer };
}

export function expectStatus(res: LightMyRequestResponse, status: number) {
  if (res.statusCode !== status) {
    throw new Error(`expected ${status}, got ${res.statusCode}: ${res.body.slice(0, 500)}`);
  }
  return res.json();
}

/** Uploads one file as multipart/form-data. */
export function upload(
  b: Browser,
  url: string,
  file: { name: string; type: string; content: string | Buffer },
) {
  const boundary = `----eigen${randomUUID().replace(/-/g, "")}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
      `Content-Type: ${file.type}\r\n\r\n`,
  );
  const body = Buffer.concat([
    head,
    Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return b.request("POST", url, undefined, {
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
}

export async function createProject(b: Browser, extra: Record<string, unknown> = {}) {
  return expectStatus(
    await b.post(api("/crm/projects"), {
      name: `Test Heights ${randomUUID().slice(0, 4)}`,
      city: "Pune",
      locality: "Baner",
      ...extra,
    }),
    201,
  ) as { id: string; name: string };
}

export async function createUnit(
  b: Browser,
  projectId: string,
  extra: Record<string, unknown> = {},
) {
  return expectStatus(
    await b.post(api(`/crm/projects/${projectId}/units`), {
      unitNumber: `${Math.floor(Math.random() * 9000) + 1000}`,
      floor: 5,
      unitType: "BHK2",
      carpetAreaHundredths: 85_000,
      facing: "EAST",
      parkingSlots: 1,
      ...extra,
    }),
    201,
  ) as { id: string; status: string; version: number; unitNumber: string };
}

/** Price list: ₹10,000 per sq ft, ₹50 per sq ft per floor from floor 1, parking ₹3 lakh, GST 5%. */
export async function createPriceList(
  b: Browser,
  projectId: string,
  extra: Record<string, unknown> = {},
) {
  return expectStatus(
    await b.post(api(`/crm/projects/${projectId}/price-lists`), {
      effectiveFrom: "2026-01-01",
      baseRateMinorPerSqft: "1000000",
      floorRiseMinorPerSqftPerFloor: "5000",
      floorRiseFromFloor: 1,
      plcMinorPerSqft: { EAST: "20000" },
      parkingMinorEach: "30000000",
      otherCharges: [{ label: "Club house", amountMinor: "20000000" }],
      gstRateBps: 500,
      ...extra,
    }),
    201,
  ) as { id: string; version: number };
}

export async function createContact(b: Browser, extra: Record<string, unknown> = {}) {
  return expectStatus(
    await b.post(api("/crm/contacts"), {
      name: `Test Buyer ${randomUUID().slice(0, 4)}`,
      phones: [{ phone: fakePhone() }],
      ...extra,
    }),
    201,
  ) as { id: string; name: string; primaryPhone: string; ownerUserId: string | null };
}

export async function pipeline(b: Browser) {
  return expectStatus(await b.get(api("/crm/pipeline")), 200) as Array<{
    id: string;
    key: string | null;
    type: string;
  }>;
}

export async function createDeal(
  b: Browser,
  contactId: string,
  extra: Record<string, unknown> = {},
) {
  return expectStatus(
    await b.post(api("/crm/deals"), { title: "Test deal", contactIds: [contactId], ...extra }),
    201,
  ) as { id: string; stageId: string; ownerUserId: string | null };
}
