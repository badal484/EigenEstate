/**
 * Prompt 8 follow-up, always run:
 *  - "Request from customer" sends the document_requested template through the hub (consent
 *    applies; the customer's language; once a day), and only for a missing item;
 *  - the page allowance alerts at 80% and 100% go to people who can change settings, once each;
 *  - deal documents are deleted (files, pages, chunks, fields) once the company's years after
 *    the deal closed have passed, with the clock moved; a small record stays.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings } from "@eigen/agent";
import {
  createContact,
  type Db,
  encryptionFromEnv,
  installStarterTemplates,
  recordConsent,
  SYSTEM_ACTOR,
} from "@eigen/db";
import { createTestDb, createTestOrganization, fakePhone } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkPageAllowance,
  createFakeDocumentModel,
  type DocumentDeps,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  processDocument,
  receiveDocument,
  RequestError,
  requestMissingDocument,
  runRetention,
  startChecklists,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
/** Monday 7 December 2026, 11:00 India time (inside the calling window). */
const MONDAY_11 = new Date("2026-12-07T05:30:00Z");
let db: Db;
let dir: string;
let deps: DocumentDeps;
let orgId: string;
let ownerId: string;
let dealId: string;
let checklistId: string;
let buyerId: string;

async function newDeal(tx: Parameters<Parameters<Db["withOrg"]>[1]>[0], locale: string) {
  const stage = await tx.pipelineStage.findFirstOrThrow({
    where: { type: "OPEN" },
    orderBy: { position: "asc" },
  });
  const contact = await createContact(
    tx,
    orgId,
    {
      name: "Meera Specimen Shah",
      phones: [{ e164: fakePhone(), isPrimary: true }],
      emails: [{ email: `meera-${randomUUID().slice(0, 8)}@example.com` }],
      preferredLocale: locale,
      ownerUserId: ownerId,
    },
    SYSTEM_ACTOR,
  );
  const deal = await tx.deal.create({
    data: {
      organizationId: orgId,
      title: "Specimen deal",
      stageId: stage.id,
      ownerUserId: ownerId,
    },
  });
  await tx.dealContact.create({
    data: { organizationId: orgId, dealId: deal.id, contactId: contact.id, isMain: true },
  });
  return { deal, contact };
}

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-doc-followup-"));
  deps = {
    db,
    encryption: encryptionFromEnv({ MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests" }),
    store: localFileStore(dir),
    scanner: fakeScanner(),
    reader: fakeReader(),
    localOcr: fakeLocalOcr(),
    model: createFakeDocumentModel(),
    embeddings: createFakeEmbeddings(),
    usdToInr: 85,
  };
  const o = await createTestOrganization(db, "Docs follow-up");
  orgId = o.organization.id;
  ownerId = o.owner.id;
  await db.withOrg(orgId, async (tx) => {
    await installStarterTemplates(tx, orgId, { approveForLocalUse: true });
    await tx.channelConnection.create({
      data: {
        organizationId: orgId,
        channel: "WHATSAPP",
        provider: "FAKE",
        name: "Fake WhatsApp",
        settings: {},
      },
    });
    const { deal, contact } = await newDeal(tx, "hi");
    const unit = await tx.unit.create({
      data: {
        organizationId: orgId,
        projectId: (
          await tx.project.create({
            data: { organizationId: orgId, name: "Specimen Residency", city: "Pune" },
          })
        ).id,
        unitNumber: `S-${randomUUID().slice(0, 4)}`,
        unitType: "BHK2",
        carpetAreaHundredths: 80_000,
      },
    });
    const booking = await tx.booking.create({
      data: {
        organizationId: orgId,
        reference: `BK-${randomUUID().slice(0, 6)}`,
        unitId: unit.id,
        dealId: deal.id,
        bookingDate: new Date("2026-11-10T00:00:00Z"),
        bookingAmountMinor: 0n,
        costSheet: { lines: [], subtotalMinor: "0", gstMinor: "0", totalMinor: "0" },
        paymentSchedule: [],
        applicantContactIds: [contact.id],
      },
    });
    await startChecklists(tx, orgId, booking.id);
    dealId = deal.id;
    buyerId = contact.id;
    checklistId = (await tx.documentChecklist.findFirstOrThrow({ where: { dealId } })).id;
  });
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

async function upload(name: string, deal: string | null = dealId) {
  const doc = await db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes: new Uint8Array(readFileSync(join(FIXTURES, name))),
      fileName: name,
      source: "UPLOAD",
      uploadedByUserId: ownerId,
      context: deal ? { dealId: deal } : {},
    }),
  );
  expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
  return doc.id;
}

const ask = (itemKey: string, requestKey = randomUUID()) =>
  db.withOrg(orgId, (tx) =>
    requestMissingDocument(tx, {
      orgId,
      dealId,
      checklistId,
      itemKey,
      userId: ownerId,
      requestKey,
      now: MONDAY_11,
    }),
  );

describe("request from customer", () => {
  it("without consent the hub blocks it (canContact decides), with the reason", async () => {
    const { message } = await ask("agreementForSale");
    expect(message.status).toBe("BLOCKED");
    expect(JSON.stringify(message.reasons)).toContain("NO_CONSENT");
    expect(message.templateKey).toBe("document_requested");
  });

  it("with consent it goes in the customer's language, once a day, and only for a missing item", async () => {
    await db.withOrg(orgId, (tx) =>
      recordConsent(
        tx,
        orgId,
        {
          contactId: buyerId,
          channel: "WHATSAPP",
          purpose: "SERVICE",
          status: "GRANTED",
          source: "test",
          evidence: "test",
          recordedAt: new Date("2026-01-01T00:00:00Z"),
        },
        SYSTEM_ACTOR,
      ),
    );
    const key = randomUUID();
    const first = await ask("allotmentLetter", key);
    expect(first.message.status).toBe("QUEUED");
    expect(first.message.locale).toBe("hi");
    expect(first.message.contactId).toBe(buyerId);
    expect(JSON.stringify(first.message.variables)).toContain("आवंटन पत्र");
    // A retry of the same click: the same message.
    const retry = await ask("allotmentLetter", key);
    expect(retry.created).toBe(false);
    expect(retry.message.id).toBe(first.message.id);
    // A second click the same day: recorded, not sent.
    expect((await ask("allotmentLetter")).message.status).toBe("SKIPPED");

    // A document already on the deal is not asked for.
    await upload("01-agreement-for-sale-en.pdf");
    await expect(ask("agreementForSale")).rejects.toMatchObject({ code: "NOT_MISSING" });
    await expect(ask("noSuchItem")).rejects.toBeInstanceOf(RequestError);
  });
});

const alerts = () =>
  db.withOrg(orgId, (tx) =>
    tx.inAppNotification.findMany({
      where: { userId: ownerId, dedupeKey: { startsWith: "document-pages:" } },
      orderBy: { createdAt: "asc" },
    }),
  );
const setAllowance = (n: number) =>
  db.withOrg(orgId, (tx) =>
    tx.documentSettings.update({
      where: { organizationId: orgId },
      data: { monthlyPageAllowance: n },
    }),
  );

describe("page allowance alerts", () => {
  it("80% and 100% each alert the people who can change settings once a month", async () => {
    for (const f of [
      "03-demand-letter-en.pdf",
      "07-channel-partner-agreement-en.pdf",
      "14-rent-agreement-en.pdf",
    ])
      await upload(f, null);
    const used = await db.withOrg(orgId, async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ n: number }>
      >`SELECT document_pages_this_month() AS n`;
      return Number(rows[0]!.n);
    });
    expect(used).toBeGreaterThanOrEqual(4);
    try {
      await alertsAt(used);
    } finally {
      await setAllowance(2000);
    }
  });
});

async function alertsAt(used: number) {
  {
    // One page short of the allowance (at least 80%): the 80% alert, once.
    await setAllowance(used + 1);
    expect(await db.withOrg(orgId, (tx) => checkPageAllowance(tx, orgId))).toBe(80);
    expect(await db.withOrg(orgId, (tx) => checkPageAllowance(tx, orgId))).toBe(80);
    expect((await alerts()).map((a) => a.dedupeKey?.slice(-3))).toEqual([":80"]);
    // Used up: the 100% alert, once; and a new document waits.
    await setAllowance(used);
    const waiting = await db.withOrg(orgId, (tx) =>
      receiveDocument(deps, tx, {
        orgId,
        bytes: new Uint8Array(readFileSync(join(FIXTURES, "04-loan-sanction-en.pdf"))),
        fileName: "loan.pdf",
        source: "UPLOAD",
        uploadedByUserId: ownerId,
        context: {},
      }),
    );
    expect(await processDocument(deps, orgId, waiting.id)).toBe("WAITING_ALLOWANCE");
    expect(await processDocument(deps, orgId, waiting.id)).toBe("WAITING_ALLOWANCE");
    const all = await alerts();
    expect(all.map((a) => a.dedupeKey?.split(":").at(-1))).toEqual(["80", "100"]);
    expect(all[1]!.title).toMatch(/used up/);
  }
}

describe("deal documents after the deal closes", () => {
  it("are deleted with their files once the company's years have passed (clock moved); a record stays", async () => {
    const closedDeal = (await db.withOrg(orgId, (tx) => newDeal(tx, "en"))).deal;
    const docId = await upload("06-sale-deed-en.pdf", closedDeal.id);
    const openDocId = await upload("15-encumbrance-certificate-en.pdf", dealId); // open deal
    const before = await db.withOrg(orgId, async (tx) => ({
      doc: await tx.document.findUniqueOrThrow({ where: { id: docId } }),
      pages: await tx.documentPage.findMany({ where: { documentId: docId } }),
    }));
    const files = [
      before.doc.maskedKey!,
      before.doc.originalKey,
      ...before.pages.map((p) => p.imageKey!),
    ].filter((k): k is string => !!k);
    expect(files.length).toBeGreaterThan(1);
    for (const f of files) expect(existsSync(join(dir, f))).toBe(true);

    // The deal is won on 10 December 2026 (its last stage change); the company keeps 3 years.
    await db.withOrg(orgId, async (tx) => {
      const won = await tx.pipelineStage.findFirstOrThrow({ where: { type: "WON" } });
      await tx.deal.update({ where: { id: closedDeal.id }, data: { stageId: won.id } });
      await tx.activity.create({
        data: {
          organizationId: orgId,
          type: "STAGE_CHANGE",
          dealId: closedDeal.id,
          metadata: { to: won.id },
          createdAt: new Date("2026-12-10T06:00:00Z"),
        },
      });
      await tx.documentSettings.update({
        where: { organizationId: orgId },
        data: { dealRetentionYears: 3 },
      });
    });

    // A day before the end of the third year: nothing happens.
    expect(await runRetention(deps, { now: new Date("2029-12-10T06:00:00Z") })).toBe(0);
    // The day after: deleted, files and all; running again changes nothing.
    expect(await runRetention(deps, { now: new Date("2029-12-11T06:00:00Z") })).toBe(1);
    expect(await runRetention(deps, { now: new Date("2029-12-11T06:00:00Z") })).toBe(0);

    const after = await db.withOrg(orgId, async (tx) => ({
      doc: await tx.document.findUniqueOrThrow({ where: { id: docId } }),
      pages: await tx.documentPage.count({ where: { documentId: docId } }),
      chunks: await tx.documentChunk.count({ where: { documentId: docId } }),
      fields: await tx.extractedField.count({ where: { documentId: docId } }),
      log: await tx.documentActivity.findFirst({
        where: { documentId: docId, action: "RETENTION_DELETED" },
      }),
      open: await tx.document.findUniqueOrThrow({ where: { id: openDocId } }),
    }));
    // The small record: it existed, what it was, and when and why it was deleted.
    expect(after.doc).toMatchObject({
      stage: "DELETED",
      type: "SALE_DEED",
      maskedKey: null,
      originalKey: null,
    });
    expect(after.doc.flags).toContain("RETENTION_DELETED");
    expect(after.log?.detail).toEqual({ reason: "DEAL_CLOSED", dealClosedOn: "2026-12-10" });
    expect([after.pages, after.chunks, after.fields]).toEqual([0, 0, 0]);
    for (const f of files) expect(existsSync(join(dir, f))).toBe(false);
    // A document of a deal that is still open stays.
    expect(after.open.stage).not.toBe("DELETED");
    expect(after.open.maskedKey).not.toBeNull();
  });
});
