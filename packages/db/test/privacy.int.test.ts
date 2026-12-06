/**
 * Privacy & India compliance tests (Prompt 11):
 * - Full company data export as encrypted ZIP (index, CSV/JSON per table, documents)
 * - Company deletion (deletes company data & files, retains legally required invoices with certificate)
 * - Buyer (data principal) erasure with legal-retention blocks
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import type { Db } from "../src/client.ts";
import { createContact } from "../src/crm/contacts.ts";
import { encryptionFromEnv } from "../src/crypto.ts";
import { SYSTEM_ACTOR } from "../src/outbox.ts";
import {
  buildCompanyExport,
  erasePrincipalData,
  executeCompanyDeletion,
  type PrivacyStorage,
} from "../src/privacy/index.ts";
import { createTestDb, createTestOrganization, fakePhone } from "../src/testing.ts";

let db: Db;
const encryption = encryptionFromEnv({
  MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-privacy-tests",
});

function memoryStorage(): PrivacyStorage & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    async getObject(key) {
      const body = files.get(key);
      return body ? { body, contentType: "application/octet-stream" } : null;
    },
    async putObject(key, body) {
      files.set(key, body);
    },
    async deleteObject(key) {
      files.delete(key);
    },
  };
}

beforeAll(() => {
  db = createTestDb();
});
afterAll(async () => {
  await db?.disconnect();
});

describe("privacy & compliance", () => {
  it("company export builds an encrypted ZIP with index, CSV, JSON, and documents", async () => {
    const org = await createTestOrganization(db, "Privacy Export Org");
    const orgId = org.organization.id;
    const storage = memoryStorage();

    await db.withOrg(orgId, async (tx) => {
      await createContact(
        tx,
        orgId,
        {
          name: "Aarav Sharma",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
        },
        SYSTEM_ACTOR,
      );
      const docKey = `docs/${orgId}/sample.pdf`;
      const encryptedDoc = await encryption.encryptBytes(tx, orgId, Buffer.from("%PDF-1.4 test"));
      await storage.putObject(docKey, encryptedDoc, "application/pdf");
      await tx.document.create({
        data: {
          organizationId: orgId,
          fileName: "agreement.pdf",
          contentType: "application/pdf",
          sizeBytes: 13,
          sha256: "a".repeat(64),
          maskedKey: docKey,
          status: "READY",
          source: "UPLOAD",
        },
      });
    });

    const out = await db.withOrg(orgId, (tx) => buildCompanyExport(tx, orgId, encryption, storage));
    expect(out.counts.contacts).toBeGreaterThanOrEqual(1);
    expect(out.filesIncluded).toBe(1);

    const zip = await db.withOrg(orgId, (tx) =>
      encryption.decryptBytes(tx, orgId, out.encryptedZip),
    );
    // Standard ZIP local file header magic bytes PK\x03\x04
    expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zip.includes("index.json")).toBe(true);
    expect(zip.includes("tables/contacts.json")).toBe(true);
    expect(zip.includes("tables/contacts.csv")).toBe(true);
    expect(zip.includes("agreement.pdf")).toBe(true);
  });

  it("company deletion deletes company data & files while retaining legally required invoices", async () => {
    const org = await createTestOrganization(db, "Privacy Delete Org");
    const orgId = org.organization.id;
    const storage = memoryStorage();

    await db.withOrg(orgId, async (tx) => {
      await createContact(
        tx,
        orgId,
        {
          name: "Delete Me",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
        },
        SYSTEM_ACTOR,
      );
      const docKey = `docs/${orgId}/del.pdf`;
      await storage.putObject(docKey, Buffer.from("x"), "application/pdf");
      await tx.document.create({
        data: {
          organizationId: orgId,
          fileName: "del.pdf",
          contentType: "application/pdf",
          sizeBytes: 1,
          sha256: "b".repeat(64),
          maskedKey: docKey,
          status: "READY",
          source: "UPLOAD",
        },
      });
      const acct = await tx.billingAccount.findUniqueOrThrow({
        where: { organizationId: orgId },
      });
      await tx.invoice.create({
        data: {
          organizationId: orgId,
          kind: "INVOICE",
          purpose: "PLAN",
          number: `EE-2627-${orgId.slice(0, 6)}`,
          financialYear: "2026-27",
          status: "ISSUED",
          subtotalMinor: 100000n,
          cgstMinor: 9000n,
          sgstMinor: 9000n,
          igstMinor: 0n,
          totalMinor: 118000n,
          supplier: { gstin: "27AABCU9603R1ZM", state: "MH" },
          customer: { state: "MH" },
          placeOfSupply: "27",
          b2b: true,
          lines: [],
          amountInWords: "One thousand one hundred eighty rupees",
          issueDate: new Date(),
          dueDate: new Date(),
        },
      });
    });

    const cert = await db.withOrg(orgId, (tx) => executeCompanyDeletion(tx, orgId, storage));
    expect(cert.deletedCounts.contacts).toBeGreaterThanOrEqual(1);
    expect(cert.deletedCounts.documents).toBe(1);
    expect(storage.files.size).toBe(0);
    expect(cert.retainedRecords.invoices).toHaveLength(1);
    expect(cert.retainedRecords.reason).toContain("GST");
  });

  it("buyer erasure blocks when bookings exist and succeeds when no legal block exists", async () => {
    const org = await createTestOrganization(db, "Principal Erase Org");
    const orgId = org.organization.id;

    const { cleanContactId, bookedContactId } = await db.withOrg(orgId, async (tx) => {
      const clean = await createContact(
        tx,
        orgId,
        {
          name: "Clean Buyer",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
        },
        SYSTEM_ACTOR,
      );
      const booked = await createContact(
        tx,
        orgId,
        {
          name: "Booked Buyer",
          phones: [{ e164: fakePhone(), isPrimary: true }],
          preferredLocale: "en",
        },
        SYSTEM_ACTOR,
      );
      const project = await tx.project.create({
        data: { organizationId: orgId, name: "Sunrise", city: "Pune", state: "MH" },
      });
      const tower = await tx.tower.create({
        data: { organizationId: orgId, projectId: project.id, name: "A" },
      });
      const unit = await tx.unit.create({
        data: {
          organizationId: orgId,
          projectId: project.id,
          towerId: tower.id,
          unitNumber: "A-101",
          unitType: "BHK2",
          floor: 1,
          carpetAreaHundredths: 80000,
          status: "BOOKED",
        },
      });
      const stage = await tx.pipelineStage.findFirstOrThrow({
        where: { organizationId: orgId },
      });
      const deal = await tx.deal.create({
        data: {
          organizationId: orgId,
          title: "Deal 1",
          stageId: stage.id,
          contacts: { create: { organizationId: orgId, contactId: booked.id, isMain: true } },
        },
      });
      await tx.booking.create({
        data: {
          organizationId: orgId,
          reference: "BK-001",
          dealId: deal.id,
          unitId: unit.id,
          status: "ACTIVE",
          bookingDate: new Date(),
          bookingAmountMinor: 500000000n,
          costSheet: {},
          paymentSchedule: [],
          applicantContactIds: [booked.id],
        },
      });
      return { cleanContactId: clean.id, bookedContactId: booked.id };
    });

    const blocked = await db.withOrg(orgId, (tx) =>
      erasePrincipalData(tx, orgId, bookedContactId, org.owner.id, SYSTEM_ACTOR),
    );
    expect(blocked?.status).toBe("PARTIALLY_BLOCKED");
    expect(blocked?.blocks[0]?.recordType).toBe("bookings");

    const erased = await db.withOrg(orgId, (tx) =>
      erasePrincipalData(tx, orgId, cleanContactId, org.owner.id, SYSTEM_ACTOR),
    );
    expect(erased?.status).toBe("COMPLETED");
    const c = await db.withOrg(orgId, (tx) =>
      tx.contact.findUniqueOrThrow({ where: { id: cleanContactId } }),
    );
    expect(c.name).toBe("Erased Buyer");
    expect(c.optedOutAll).toBe(true);
  });
});
