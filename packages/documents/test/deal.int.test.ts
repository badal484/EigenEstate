/**
 * A deal's documents together: the checklist is worked out from the documents, partner terms
 * set the brokerage (with its calculation; GST and TDS as estimates), a price that differs from
 * the booking becomes a check for a person, the evidence pack is signed and a changed file or
 * manifest is found, and identity documents are deleted when their keep-until date passes.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeEmbeddings, searchDocuments } from "@eigen/agent";
import { type Db, encryptionFromEnv } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildEvidencePack,
  createFakeDocumentModel,
  dealChecklists,
  type DocumentDeps,
  deleteForRetention,
  fakeLocalOcr,
  fakeReader,
  fakeScanner,
  localFileStore,
  processDocument,
  receiveDocument,
  reviewField,
  startChecklists,
  updateBrokerage,
  verifyEvidencePack,
} from "../src/index.ts";

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
const KEY = "local-dev-only-evidence-signing-key-for-tests";
let db: Db;
let dir: string;
let deps: DocumentDeps;
let orgId: string;
let ownerId: string;
let dealId: string;
let bookingId: string;
let buyerId: string;

beforeAll(async () => {
  db = createTestDb();
  dir = mkdtempSync(join(tmpdir(), "eigen-doc-deal-"));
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
  const o = await createTestOrganization(db, "Docs deal");
  orgId = o.organization.id;
  ownerId = o.owner.id;
  await db.withOrg(orgId, async (tx) => {
    const project = await tx.project.create({
      data: { organizationId: orgId, name: "Specimen Residency", city: "Pune" },
    });
    const unit = await tx.unit.create({
      data: {
        organizationId: orgId,
        projectId: project.id,
        unitNumber: `S-${randomUUID().slice(0, 4)}`,
        unitType: "BHK3",
        carpetAreaHundredths: 110_000,
      },
    });
    const firm = await tx.channelPartnerFirm.create({
      data: { organizationId: orgId, name: "Specimen Realty (fictional)", status: "EMPANELLED" },
    });
    const stage = await tx.pipelineStage.findFirstOrThrow({ orderBy: { position: "asc" } });
    const contact = await tx.contact.create({
      data: { organizationId: orgId, name: "Meera Specimen Shah", ownerUserId: ownerId },
    });
    const deal = await tx.deal.create({
      data: {
        organizationId: orgId,
        title: "Specimen deal",
        stageId: stage.id,
        ownerUserId: ownerId,
        unitId: unit.id,
      },
    });
    await tx.dealContact.create({
      data: { organizationId: orgId, dealId: deal.id, contactId: contact.id, isMain: true },
    });
    const booking = await tx.booking.create({
      data: {
        organizationId: orgId,
        reference: `BK-${randomUUID().slice(0, 6)}`,
        unitId: unit.id,
        dealId: deal.id,
        bookingDate: new Date("2027-01-10T00:00:00Z"),
        bookingAmountMinor: 0n,
        // ₹1.20 crore in the CRM; the agreement says ₹1.25 crore (a check for a person).
        costSheet: {
          lines: [],
          subtotalMinor: "1200000000",
          gstMinor: "0",
          totalMinor: "1200000000",
        },
        paymentSchedule: [],
        applicantContactIds: [contact.id],
        channelPartnerFirmId: firm.id,
      },
    });
    dealId = deal.id;
    bookingId = booking.id;
    buyerId = contact.id;
    await startChecklists(tx, orgId, booking.id);
    await startChecklists(tx, orgId, booking.id); // runs twice
  });
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db?.disconnect();
});

async function upload(name: string) {
  const doc = await db.withOrg(orgId, (tx) =>
    receiveDocument(deps, tx, {
      orgId,
      bytes: new Uint8Array(readFileSync(join(FIXTURES, name))),
      fileName: name,
      source: "UPLOAD",
      uploadedByUserId: ownerId,
      context: { dealId, bookingId },
    }),
  );
  expect(await processDocument(deps, orgId, doc.id)).toBe("READY");
  return db.withOrg(orgId, (tx) => tx.document.findUniqueOrThrow({ where: { id: doc.id } }));
}
const confirmAll = (documentId: string) =>
  db.withOrg(orgId, async (tx) => {
    const fields = await tx.extractedField.findMany({
      where: { documentId, status: "PROPOSED" },
    });
    for (const f of fields) await reviewField(tx, orgId, f.id, ownerId, { action: "ACCEPT" });
  });

describe("a deal's documents", () => {
  it("the checklist follows the documents", async () => {
    let lists = await db.withOrg(orgId, (tx) => dealChecklists(tx, dealId));
    expect(lists.map((l) => l.kind)).toEqual(["NEW_BOOKING_PRIMARY", "CHANNEL_PARTNER_MANDATE"]);
    const item = (kind: string, key: string) =>
      lists.find((l) => l.kind === kind)!.items.find((i) => i.key === key)!;
    expect(item("NEW_BOOKING_PRIMARY", "agreementForSale").status).toBe("MISSING");

    const agreement = await upload("01-agreement-for-sale-en.pdf");
    expect(agreement.dealId).toBe(dealId);
    lists = await db.withOrg(orgId, (tx) => dealChecklists(tx, dealId));
    expect(item("NEW_BOOKING_PRIMARY", "agreementForSale")).toMatchObject({
      status: "FOUND",
      documentIds: [agreement.id],
    });
  });

  it("partner terms set the brokerage once the agreement is confirmed; a price difference is a check", async () => {
    const cp = await upload("07-channel-partner-agreement-en.pdf");
    await confirmAll(cp.id);
    let item = await db.withOrg(orgId, (tx) => tx.brokerageItem.findUnique({ where: { dealId } }));
    // 2% of ₹1.20 crore = ₹2,40,000; not invoiceable before the agreement is confirmed.
    expect(item).toMatchObject({ termsSource: "FIELDS", status: "NOT_YET_DUE" });
    expect(item!.expectedMinor).toBe(24000000n);
    const calc = item!.calculation as { gstEstimateMinor: string; tdsEstimateMinor: string };
    expect(calc).toMatchObject({ gstEstimateMinor: "4320000", tdsEstimateMinor: "480000" });

    const agreement = await db.withOrg(orgId, (tx) =>
      tx.document.findFirstOrThrow({ where: { dealId, type: "AGREEMENT_FOR_SALE" } }),
    );
    await confirmAll(agreement.id);
    item = await db.withOrg(orgId, (tx) => tx.brokerageItem.findUnique({ where: { dealId } }));
    expect(item!.status).toBe("INVOICEABLE");
    await db.withOrg(orgId, (tx) =>
      updateBrokerage(
        tx,
        orgId,
        item!.id,
        { action: "RECEIVED", amountMinor: 24000000n },
        {
          type: "USER",
          userId: ownerId,
        },
      ),
    );
    const checks = await db.withOrg(orgId, (tx) =>
      tx.documentCheck.findMany({ where: { dealId }, orderBy: { code: "asc" } }),
    );
    expect(checks.map((c) => c.code)).toContain("PRICE_DIFFERS_FROM_BOOKING");
    // The CRM was not changed by the document.
    const booking = await db.withOrg(orgId, (tx) =>
      tx.booking.findUniqueOrThrow({ where: { id: bookingId } }),
    );
    expect((booking.costSheet as { totalMinor: string }).totalMinor).toBe("1200000000");
  });

  it("the evidence pack is signed; a changed file, a changed manifest or a wrong key is found", async () => {
    const aadhaar = await upload("10-aadhaar-card-scan.png");
    const pack = await db.withOrg(orgId, (tx) =>
      buildEvidencePack(deps, tx, { orgId, dealId, userId: ownerId, signingKey: KEY }),
    );
    expect(verifyEvidencePack(pack.zip, KEY)).toEqual({ ok: true, files: 2 });
    // Identity documents stay out by default.
    expect(pack.manifest.files.map((f) => f.documentId)).not.toContain(aadhaar.id);
    expect(pack.manifest.fields.every((f) => f.quote.length > 0)).toBe(true);
    expect(verifyEvidencePack(pack.zip, "another-key-entirely-0123456789")).toMatchObject({
      ok: false,
      reason: "BAD_SIGNATURE",
    });

    const entries = unzipSync(pack.zip);
    const path = pack.manifest.files[0]!.path;
    const changedFile = zipSync({ ...entries, [path]: strToU8("changed") });
    expect(verifyEvidencePack(changedFile, KEY)).toMatchObject({
      ok: false,
      reason: "FILE_CHANGED",
    });

    const manifest = JSON.parse(strFromU8(entries["manifest.json"]!));
    manifest.fields[0].value = "₹1";
    const changedManifest = zipSync({
      ...entries,
      "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    });
    expect(verifyEvidencePack(changedManifest, KEY)).toMatchObject({
      ok: false,
      reason: "BAD_SIGNATURE",
    });
    const extra = zipSync({ ...entries, "files/99-extra.pdf": strToU8("x") });
    expect(verifyEvidencePack(extra, KEY)).toMatchObject({ ok: false, reason: "EXTRA_FILE" });
  });

  it("the advisor searches only this buyer's shareable documents, never identity documents", async () => {
    const asBuyer = await db.withAdvisor(
      { orgId, contactId: buyerId, sessionId: randomUUID() },
      async (tx) => ({
        hits: await searchDocuments(tx, deps.embeddings, "possession date agreement", {
          limit: 20,
        }),
        docs: await tx.document.findMany({ select: { type: true } }),
      }),
    );
    const types = new Set(asBuyer.hits.map((h) => h.documentType));
    expect(types.has("AGREEMENT_FOR_SALE")).toBe(true);
    expect(types.has("ID_DOCUMENT")).toBe(false);
    expect(types.has("CHANNEL_PARTNER_AGREEMENT")).toBe(false); // not a shareable type
    expect(asBuyer.docs.map((d) => d.type).sort()).toEqual(["AGREEMENT_FOR_SALE"]);

    const stranger = await db.withOrg(orgId, (tx) =>
      tx.contact.create({ data: { organizationId: orgId, name: "Other Specimen" } }),
    );
    const asStranger = await db.withAdvisor(
      { orgId, contactId: stranger.id, sessionId: randomUUID() },
      (tx) => searchDocuments(tx, deps.embeddings, "possession date agreement", { limit: 20 }),
    );
    expect(asStranger).toEqual([]);
  });

  it("an identity document is deleted when its keep-until date passes", async () => {
    const id = await db.withOrg(orgId, (tx) =>
      tx.document.findFirstOrThrow({ where: { dealId, type: "ID_DOCUMENT" } }),
    );
    expect(id.retentionUntil).not.toBeNull();
    const key = id.maskedKey!;
    expect(existsSync(join(dir, key))).toBe(true);
    await db.withOrg(orgId, (tx) =>
      tx.document.update({
        where: { id: id.id },
        data: { retentionUntil: new Date("2026-01-01T00:00:00Z") },
      }),
    );
    expect(await deleteForRetention(deps, orgId, id.id)).toBe(true);
    expect(await deleteForRetention(deps, orgId, id.id)).toBe(false); // runs twice
    const after = await db.withOrg(orgId, async (tx) => ({
      doc: await tx.document.findUniqueOrThrow({ where: { id: id.id } }),
      pages: await tx.documentPage.count({ where: { documentId: id.id } }),
    }));
    expect(after.doc).toMatchObject({ maskedKey: null, originalKey: null, stage: "DELETED" });
    expect(after.doc.flags).toContain("RETENTION_DELETED");
    expect(after.pages).toBe(0);
    expect(existsSync(join(dir, key))).toBe(false);
  });
});
