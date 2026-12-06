/**
 * Checklists and consistency checks. A checklist is worked out when it is read (from the
 * deal's documents and confirmed fields), so it never drifts from the documents. A mismatch
 * between documents and the CRM becomes a check for a person; nothing is silently overwritten.
 */
import { type HubOptions, sendNotification, type TenantTx } from "@eigen/db";
import {
  CHECKLISTS,
  type ChecklistItemStatus,
  type ChecklistKind,
  checklistRequestName,
  todayIn,
} from "@eigen/shared";
import type { ExtractedField } from "@prisma/client";
import { raiseCheck } from "./deadlines.ts";

/** The checklists a booking starts (primary sale; a partner deal also gets the mandate list). */
export async function startChecklists(tx: TenantTx, orgId: string, bookingId: string) {
  const b = await tx.booking.findUnique({ where: { id: bookingId } });
  if (!b) return;
  const kinds: ChecklistKind[] = ["NEW_BOOKING_PRIMARY"];
  if (b.channelPartnerFirmId) kinds.push("CHANNEL_PARTNER_MANDATE");
  await tx.documentChecklist.createMany({
    data: kinds.map((kind) => ({ organizationId: orgId, dealId: b.dealId, bookingId, kind })),
    skipDuplicates: true,
  });
}

export interface ChecklistView {
  id: string;
  kind: string;
  items: Array<{
    key: string;
    status: ChecklistItemStatus;
    optional: boolean;
    documentIds: string[];
    expiresOn: string | null;
  }>;
}

/** A deal's checklists with each item's status today. */
export async function dealChecklists(tx: TenantTx, dealId: string): Promise<ChecklistView[]> {
  const lists = await tx.documentChecklist.findMany({
    where: { dealId },
    orderBy: { createdAt: "asc" },
  });
  if (!lists.length) return [];
  const docs = await tx.document.findMany({
    where: { dealId, status: "READY" },
    select: { id: true, type: true },
  });
  const openChecks = await tx.documentCheck.findMany({
    where: { dealId, resolvedAt: null, documentId: { not: null } },
    select: { documentId: true },
  });
  const inconsistent = new Set(openChecks.map((c) => c.documentId));
  const fields = await tx.extractedField.findMany({
    where: { documentId: { in: docs.map((d) => d.id) }, status: { in: ["CONFIRMED", "EDITED"] } },
  });
  const today = todayIn("Asia/Kolkata");
  return lists.map((list) => ({
    id: list.id,
    kind: list.kind,
    items: (CHECKLISTS[list.kind as ChecklistKind] ?? []).map((def) => {
      const found = docs.filter((d) => def.types.includes(d.type as never));
      const ids = found.map((d) => d.id);
      const expiry = def.expiresWith
        ? (fields
            .filter(
              (f) =>
                ids.includes(f.documentId) && f.key === def.expiresWith && f.valueType === "DATE",
            )
            .map((f) => f.value as string)
            .sort()
            .at(-1) ?? null)
        : null;
      const status: ChecklistItemStatus = !found.length
        ? "MISSING"
        : ids.some((id) => inconsistent.has(id))
          ? "INCONSISTENT"
          : expiry && expiry < today
            ? "EXPIRED"
            : "FOUND";
      return {
        key: def.key,
        status,
        optional: def.optional ?? false,
        documentIds: ids,
        expiresOn: expiry,
      };
    }),
  }));
}

export class RequestError extends Error {
  constructor(readonly code: "NOT_FOUND" | "NOT_MISSING" | "NOT_REQUESTABLE" | "NO_CONTACT") {
    super(code);
    this.name = "RequestError";
  }
}

/**
 * "Request from customer" on a missing (or expired) checklist item: the document_requested
 * template through the notification hub, which checks canContact (consent, quiet hours, DND)
 * and renders it in the customer's language. The item name follows the same language order
 * (customer, company default, English). The same request within a day is sent once.
 */
export async function requestMissingDocument(
  tx: TenantTx,
  input: {
    orgId: string;
    dealId: string;
    checklistId: string;
    itemKey: string;
    /** Defaults to the deal's main contact. */
    contactId?: string | null;
    userId: string;
    /** From the request, so a retry never sends twice. */
    requestKey: string;
    now?: Date;
  },
  hubOptions: HubOptions = {},
) {
  const list = (await dealChecklists(tx, input.dealId)).find((l) => l.id === input.checklistId);
  const item = list?.items.find((i) => i.key === input.itemKey);
  if (!list || !item) throw new RequestError("NOT_FOUND");
  if (item.status !== "MISSING" && item.status !== "EXPIRED") throw new RequestError("NOT_MISSING");
  const party = await tx.dealContact.findFirst({
    where: {
      dealId: input.dealId,
      ...(input.contactId ? { contactId: input.contactId } : {}),
    },
    orderBy: [{ isMain: "desc" }, { createdAt: "asc" }],
    include: { contact: { select: { id: true, preferredLocale: true } } },
  });
  if (!party) throw new RequestError("NO_CONTACT");
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: input.orgId },
    select: { defaultLocale: true },
  });
  const name = checklistRequestName(input.itemKey, [
    party.contact.preferredLocale,
    org.defaultLocale,
    "en",
  ]);
  if (!name) throw new RequestError("NOT_REQUESTABLE");
  return sendNotification(
    tx,
    {
      organizationId: input.orgId,
      recipient: { type: "CONTACT", contactId: party.contact.id },
      purpose: "SERVICE",
      templateKey: "document_requested",
      variables: { document: name },
      channels: "TEMPLATE_DEFAULT",
      idempotencyKey: `doc-request:${input.checklistId}:${input.itemKey}:${party.contact.id}:${input.requestKey}`,
      dedupe: {
        key: `doc-request:${input.dealId}:${input.itemKey}:${party.contact.id}`,
        windowMinutes: 24 * 60,
      },
      related: {
        dealId: input.dealId,
        documentRef: `checklist:${input.checklistId}:${input.itemKey}`,
      },
      createdByUserId: input.userId,
      now: input.now,
    },
    hubOptions,
  );
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\b(mr|mrs|ms|shri|smt|dr)\.?\s+/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * After a field is confirmed: compare it with the CRM (price with the booking's cost sheet,
 * buyer names with the deal's contacts). A difference becomes a check; nothing is changed.
 */
export async function consistencyChecks(tx: TenantTx, orgId: string, field: ExtractedField) {
  const doc = await tx.document.findUnique({
    where: { id: field.documentId },
    select: { id: true, type: true, dealId: true },
  });
  if (!doc?.dealId) return;
  if (field.key === "price" && field.valueType === "MONEY") {
    const booking = await tx.booking.findFirst({ where: { dealId: doc.dealId, status: "ACTIVE" } });
    const total = (booking?.costSheet as { totalMinor?: string } | null)?.totalMinor;
    if (booking && total && total !== field.value) {
      await raiseCheck(tx, orgId, {
        code: "PRICE_DIFFERS_FROM_BOOKING",
        dealId: doc.dealId,
        documentId: doc.id,
        dedupeKey: `price:${field.id}`,
        details: { documentMinor: field.value as string, bookingMinor: total, fieldId: field.id },
      });
    }
  }
  if (field.valueType === "PARTY" && /^(buyerName|borrowerName|tenantName)$/.test(field.key)) {
    const links = await tx.dealContact.findMany({
      where: { dealId: doc.dealId },
      select: { contactId: true },
    });
    const contacts = await tx.contact.findMany({
      where: { id: { in: links.map((l) => l.contactId) } },
      select: { name: true },
    });
    const name = plain(String(field.value));
    const known = contacts.some((c) => {
      const n = plain(c.name);
      return n === name || n.includes(name) || name.includes(n);
    });
    if (contacts.length && !known) {
      await raiseCheck(tx, orgId, {
        code: "NAME_DIFFERS_FROM_CRM",
        dealId: doc.dealId,
        documentId: doc.id,
        dedupeKey: `name:${field.id}`,
        // Ids only: the names are on the screen, never copied into the check.
        details: { fieldId: field.id },
      });
    }
  }
}

/** A person resolves a check (with a note); it stays in the history. */
export async function resolveCheck(tx: TenantTx, checkId: string, userId: string, note: string) {
  const check = await tx.documentCheck.findUnique({ where: { id: checkId } });
  if (!check || check.resolvedAt) return check;
  return tx.documentCheck.update({
    where: { id: check.id },
    data: {
      resolvedAt: new Date(),
      details: {
        ...(check.details as Record<string, unknown>),
        resolvedBy: userId,
        note: note.slice(0, 500),
      },
    },
  });
}
