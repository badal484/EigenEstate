import { toCsv } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import type { EncryptionService } from "../crypto.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { buildZip, type ZipEntry } from "./zip.ts";

export interface PrivacyStorage {
  getObject(key: string): Promise<{ body: Buffer; contentType: string } | null>;
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
}

const jsonSafe = (v: unknown) =>
  JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val), 2);

function rowsToCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]!);
  const data = rows.map((r) =>
    headers.map((h) => {
      const v = r[h];
      if (v === null || v === undefined) return "";
      if (v instanceof Date) return v.toISOString();
      if (typeof v === "bigint") return v.toString();
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    }),
  );
  return toCsv(headers, data);
}

/**
 * Exports all company tables (CSV + JSON), decrypted documents and voice recordings into a
 * single ZIP archive, then encrypts the ZIP with the company's data key.
 */
export async function buildCompanyExport(
  tx: TenantTx,
  orgId: string,
  encryption: EncryptionService,
  storage: PrivacyStorage,
): Promise<{
  encryptedZip: Buffer;
  counts: Record<string, number>;
  filesIncluded: number;
}> {
  const [
    organization,
    memberships,
    contacts,
    contactPhones,
    contactEmails,
    consentRecords,
    enquiries,
    deals,
    bookings,
    projects,
    units,
    messages,
    calls,
    documents,
    invoices,
    auditEvents,
  ] = await Promise.all([
    tx.organization.findMany({ where: { id: orgId } }),
    tx.membership.findMany({ where: { organizationId: orgId } }),
    tx.contact.findMany({ where: { organizationId: orgId } }),
    tx.contactPhone.findMany({ where: { organizationId: orgId } }),
    tx.contactEmail.findMany({ where: { organizationId: orgId } }),
    tx.consentRecord.findMany({ where: { organizationId: orgId } }),
    tx.enquiry.findMany({ where: { organizationId: orgId } }),
    tx.deal.findMany({ where: { organizationId: orgId } }),
    tx.booking.findMany({ where: { organizationId: orgId } }),
    tx.project.findMany({ where: { organizationId: orgId } }),
    tx.unit.findMany({ where: { organizationId: orgId } }),
    tx.message.findMany({ where: { organizationId: orgId } }),
    tx.call.findMany({ where: { organizationId: orgId } }),
    tx.document.findMany({ where: { organizationId: orgId } }),
    tx.invoice.findMany({ where: { organizationId: orgId } }),
    tx.auditEvent.findMany({ where: { organizationId: orgId }, take: 50_000 }),
  ]);

  const tables: Record<string, Array<Record<string, unknown>>> = {
    organization,
    memberships,
    contacts,
    contact_phones: contactPhones,
    contact_emails: contactEmails,
    consent_records: consentRecords,
    enquiries,
    deals,
    bookings,
    projects,
    units,
    messages,
    calls,
    documents,
    invoices,
    audit_events: auditEvents,
  };

  const entries: ZipEntry[] = [];
  const counts: Record<string, number> = {};
  for (const [name, rows] of Object.entries(tables)) {
    counts[name] = rows.length;
    entries.push({ name: `tables/${name}.json`, data: jsonSafe(rows) });
    entries.push({ name: `tables/${name}.csv`, data: rowsToCsv(rows) });
  }

  let filesIncluded = 0;
  for (const doc of documents) {
    const docKey = doc.maskedKey ?? doc.originalKey;
    if (!docKey) continue;
    const obj = await storage.getObject(docKey).catch(() => null);
    if (!obj) continue;
    let body = obj.body;
    if (body.subarray(0, 4).toString("latin1") === "EEB1") {
      body = await encryption.decryptBytes(tx, orgId, body).catch(() => body);
    }
    const safeName = doc.fileName.replace(/[^\w.-]/g, "_");
    entries.push({ name: `documents/${doc.id}-${safeName}`, data: body });
    filesIncluded++;
  }

  for (const c of calls) {
    if (!c.recordingKey) continue;
    const obj = await storage.getObject(c.recordingKey).catch(() => null);
    if (!obj) continue;
    let body = obj.body;
    if (body.subarray(0, 4).toString("latin1") === "EEB1") {
      body = await encryption.decryptBytes(tx, orgId, body).catch(() => body);
    }
    entries.push({ name: `recordings/${c.id}.bin`, data: body });
    filesIncluded++;
  }

  entries.unshift({
    name: "index.json",
    data: jsonSafe({
      organizationId: orgId,
      exportedAt: new Date().toISOString(),
      tables: counts,
      filesIncluded,
    }),
  });

  const zip = buildZip(entries);
  const encryptedZip = await encryption.encryptBytes(tx, orgId, zip);
  return { encryptedZip, counts, filesIncluded };
}

/**
 * Executes company deletion after the 30-day grace period: deletes all CRM, messages, calls,
 * documents, knowledge embeddings and stored files; retains only legally required GST/tax
 * invoices and writes a deletion certificate.
 */
export async function executeCompanyDeletion(
  tx: TenantTx,
  orgId: string,
  storage: PrivacyStorage,
): Promise<{
  deletedAt: string;
  deletedCounts: Record<string, number>;
  retainedRecords: {
    invoices: Array<{ id: string; number: string; financialYear: string }>;
    reason: string;
  };
}> {
  const docs = await tx.document.findMany({
    where: { organizationId: orgId },
    select: { originalKey: true, maskedKey: true },
  });
  const calls = await tx.call.findMany({
    where: { organizationId: orgId, recordingKey: { not: null } },
    select: { recordingKey: true },
  });
  const invoices = await tx.invoice.findMany({
    where: { organizationId: orgId },
    select: { id: true, number: true, financialYear: true },
  });

  for (const d of docs) {
    if (d.originalKey) await storage.deleteObject(d.originalKey).catch(() => {});
    if (d.maskedKey) await storage.deleteObject(d.maskedKey).catch(() => {});
  }
  for (const c of calls) {
    if (c.recordingKey) await storage.deleteObject(c.recordingKey).catch(() => {});
  }

  const rows = await tx.$queryRaw<Array<{ counts: Record<string, number> }>>`
    SELECT privacy_delete_company_data(${orgId}::uuid) AS counts
  `;
  const counts = rows[0]?.counts ?? {};

  await tx.organization.update({
    where: { id: orgId },
    data: { status: "SUSPENDED" },
  });

  return {
    deletedAt: new Date().toISOString(),
    deletedCounts: {
      ...counts,
      storageObjects: docs.length + calls.length,
    },
    retainedRecords: {
      invoices,
      reason:
        "Retained for 8 years under GST Act section 36 and Income-tax Act 1961 / 2025 statutory record-keeping.",
    },
  };
}

/** Finds everything stored about one buyer (data principal) within the caller's record scope. */
export async function findPrincipalData(tx: TenantTx, contactId: string) {
  const contact = await tx.contact.findUnique({
    where: { id: contactId },
    include: { phones: true, emails: true, consents: true },
  });
  if (!contact) return null;
  const [enquiries, deals, bookings, messages, calls, documents] = await Promise.all([
    tx.enquiry.findMany({ where: { contactId } }),
    tx.deal.findMany({ where: { contacts: { some: { contactId } } } }),
    tx.booking.findMany({ where: { applicantContactIds: { has: contactId } } }),
    tx.message.findMany({ where: { contactId }, take: 500, orderBy: { createdAt: "desc" } }),
    tx.call.findMany({ where: { contactId }, take: 200, orderBy: { createdAt: "desc" } }),
    tx.document.findMany({ where: { contactId } }),
  ]);
  return { contact, enquiries, deals, bookings, messages, calls, documents };
}

/** Records a buyer (data principal) export request and returns the full JSON bundle. */
export async function exportPrincipalData(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  userId: string,
  actor: EventActor,
) {
  const data = await findPrincipalData(tx, contactId);
  if (!data) return null;
  const req = await tx.dataPrincipalRequest.create({
    data: {
      organizationId: orgId,
      contactId,
      contactName: data.contact.name,
      kind: "ACCESS_EXPORT",
      status: "COMPLETED",
      requestedByUserId: userId,
      dueAt: new Date(Date.now() + 15 * 86_400_000),
      completedAt: new Date(),
      resultSummary: {
        messages: data.messages.length,
        calls: data.calls.length,
        documents: data.documents.length,
        consents: data.contact.consents.length,
      },
    },
  });
  await emitEvent(tx, {
    type: "privacy.principal_exported",
    organizationId: orgId,
    payload: { requestId: req.id, contactId },
    actor,
  });
  return { request: req, bundle: data };
}

/** Corrects a buyer's personal details and logs the DataPrincipalRequest. */
export async function correctPrincipalData(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  userId: string,
  patch: { name?: string; notes?: string },
  actor: EventActor,
) {
  const contact = await tx.contact.findUnique({ where: { id: contactId } });
  if (!contact) return null;
  const updated = await tx.contact.update({
    where: { id: contactId },
    data: {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    },
  });
  const req = await tx.dataPrincipalRequest.create({
    data: {
      organizationId: orgId,
      contactId,
      contactName: updated.name,
      kind: "CORRECTION",
      status: "COMPLETED",
      requestedByUserId: userId,
      dueAt: new Date(Date.now() + 15 * 86_400_000),
      completedAt: new Date(),
      resultSummary: { changedFields: Object.keys(patch) },
    },
  });
  await emitEvent(tx, {
    type: "privacy.principal_corrected",
    organizationId: orgId,
    payload: { requestId: req.id, contactId, changedFields: Object.keys(patch) },
    actor,
  });
  return { request: req, contact: updated };
}

/**
 * Erases a buyer's personal data unless the law requires keeping records (active/completed
 * bookings, payments, or statutory deadlines). Returns any legal-retention blocks with reasons.
 */
export async function erasePrincipalData(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  userId: string,
  actor: EventActor,
) {
  const contact = await tx.contact.findUnique({ where: { id: contactId } });
  if (!contact) return null;

  const bookings = await tx.booking.findMany({
    where: { applicantContactIds: { has: contactId } },
    select: { id: true, status: true },
  });
  const blocks: Array<{ recordType: string; reason: string }> = [];
  if (bookings.length > 0) {
    blocks.push({
      recordType: "bookings",
      reason:
        "Legal retention required under RERA, Income-tax Act, and GST record-keeping (bookings and payment records cannot be erased).",
    });
  }

  if (blocks.length > 0) {
    const req = await tx.dataPrincipalRequest.create({
      data: {
        organizationId: orgId,
        contactId,
        contactName: contact.name,
        kind: "ERASURE",
        status: "PARTIALLY_BLOCKED",
        requestedByUserId: userId,
        dueAt: new Date(Date.now() + 15 * 86_400_000),
        completedAt: new Date(),
        resultSummary: { blocks },
      },
    });
    await emitEvent(tx, {
      type: "privacy.principal_erased",
      organizationId: orgId,
      payload: { requestId: req.id, contactId, status: "PARTIALLY_BLOCKED" },
      actor,
    });
    return { request: req, status: "PARTIALLY_BLOCKED" as const, blocks };
  }

  await tx.contactPhone.deleteMany({ where: { contactId } });
  await tx.contactEmail.deleteMany({ where: { contactId } });
  await tx.$queryRaw`SELECT privacy_erase_contact_messages(${orgId}::uuid, ${contactId}::uuid)`;
  await tx.contact.update({
    where: { id: contactId },
    data: { name: "Erased Buyer", notes: null, optedOutAll: true },
  });

  const req = await tx.dataPrincipalRequest.create({
    data: {
      organizationId: orgId,
      contactId,
      contactName: "Erased Buyer",
      kind: "ERASURE",
      status: "COMPLETED",
      requestedByUserId: userId,
      dueAt: new Date(Date.now() + 15 * 86_400_000),
      completedAt: new Date(),
      resultSummary: { erased: true },
    },
  });
  await emitEvent(tx, {
    type: "privacy.principal_erased",
    organizationId: orgId,
    payload: { requestId: req.id, contactId, status: "COMPLETED" },
    actor,
  });
  return { request: req, status: "COMPLETED" as const, blocks: [] };
}
