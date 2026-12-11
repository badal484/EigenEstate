import {
  CONTACT_TYPES,
  type ContactChannel,
  type DuplicateMode,
  fieldsWithAadhaar,
  hasPermission,
  IMPORT_FIELDS,
  type ImportKind,
  isSupportedLocale,
  normalizePhone,
  parseConsentCell,
  parseCsvWithHeaders,
  parseFacing,
  parseIndianAmount,
  parsePurpose,
  parseUnitType,
  projectKey,
  projectNameFromCell,
  type Requirement,
  splitList,
  sqftToHundredths,
} from "@eigen/shared";
import type { Db, TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { recordConsent } from "./consent.ts";
import { createContact, findDuplicateContact } from "./contacts.ts";
import { createEnquiry } from "./enquiries.ts";

/** One problem in one CSV row. Row 2 is the first data row (row 1 is the header). No personal data. */
export interface ImportRowError {
  row: number;
  error: string;
  field?: string;
}

export interface ImportOptions {
  kind: ImportKind;
  /** Our field -> CSV column name. */
  mapping: Record<string, string>;
  duplicateMode: DuplicateMode;
  consentEvidence: string | null;
  projectId: string | null;
  /** Campaign list audience to add every created or matched contact to (Prompt 7). */
  audienceId?: string | null;
  /** Check only: nothing is written. */
  dryRun: boolean;
  actor: EventActor;
  /** The importer: owner of new records unless an owner column says otherwise. */
  userId: string;
  /** May the importer give records to other people (owner column)? */
  canAssign: boolean;
  /** May the importer add projects (properties.edit)? A "project" cell naming a project the
   * company does not have yet then adds it; otherwise that row is refused. */
  canCreateProjects?: boolean;
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: ImportRowError[];
}

/** Problems with the mapping itself (before any row is read). */
export function checkImportMapping(
  kind: ImportKind,
  mapping: Record<string, string>,
  headers: readonly string[],
  consentEvidence: string | null,
): string[] {
  const problems: string[] = [];
  const fields = IMPORT_FIELDS[kind];
  for (const f of fields) {
    if (f.required && !mapping[f.field]) problems.push(`MAPPING_MISSING:${f.field}`);
  }
  for (const [field, column] of Object.entries(mapping)) {
    if (!fields.some((f) => f.field === field)) problems.push(`UNKNOWN_FIELD:${field}`);
    if (!headers.includes(column)) problems.push(`UNKNOWN_COLUMN:${field}`);
  }
  if (mapping.consent && !consentEvidence?.trim()) problems.push("CONSENT_EVIDENCE_MISSING");
  return problems;
}

class RowError extends Error {
  constructor(
    readonly code: string,
    readonly field?: string,
  ) {
    super(code);
  }
}

const CONSENT_CHANNELS: ContactChannel[] = ["CALL", "WHATSAPP", "SMS", "EMAIL"];

/**
 * Runs (or, with dryRun, only checks) a batch of CSV rows. `firstRow` is the CSV row number of
 * rows[0]. `seen` remembers keys across batches to catch duplicates inside the file.
 */
export async function runImportRows(
  tx: TenantTx,
  orgId: string,
  rows: ReadonlyArray<Record<string, string>>,
  firstRow: number,
  opts: ImportOptions,
  seen: Set<string>,
): Promise<ImportResult> {
  const result: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] };
  const ownerCache = new Map<string, string | null>();
  const towerCache = new Map<string, string | null>();
  const projects: ProjectCache = { byKey: null, city: null };

  for (const [i, row] of rows.entries()) {
    const rowNo = firstRow + i;
    const v = (field: string) =>
      opts.mapping[field] ? (row[opts.mapping[field]!] ?? "").trim() : "";
    try {
      // Every check runs before the first write of a row, so a bad row writes nothing.
      const outcome = await processRow(tx, orgId, v, opts, seen, {
        ownerCache,
        towerCache,
        projects,
      });
      result[outcome]++;
    } catch (error) {
      if (error instanceof RowError) {
        result.errors.push({
          row: rowNo,
          error: error.code,
          ...(error.field ? { field: error.field } : {}),
        });
      } else {
        throw error;
      }
    }
  }
  return result;
}

async function ownerFor(
  tx: TenantTx,
  email: string,
  opts: ImportOptions,
  cache: Map<string, string | null>,
): Promise<string> {
  if (!email) return opts.userId;
  const key = email.toLowerCase();
  if (!cache.has(key)) {
    const m = await tx.membership.findFirst({
      where: { status: "ACTIVE", user: { email: key } },
      select: { userId: true },
    });
    cache.set(key, m?.userId ?? null);
  }
  const id = cache.get(key);
  if (!id) throw new RowError("OWNER_NOT_FOUND", "ownerEmail");
  if (id !== opts.userId && !opts.canAssign) throw new RowError("OWNER_NOT_ALLOWED", "ownerEmail");
  return id;
}

async function processRow(
  tx: TenantTx,
  orgId: string,
  v: (field: string) => string,
  opts: ImportOptions,
  seen: Set<string>,
  caches: {
    ownerCache: Map<string, string | null>;
    towerCache: Map<string, string | null>;
    projects: ProjectCache;
  },
): Promise<"created" | "updated" | "skipped"> {
  if (opts.kind === "UNITS") return processUnitRow(tx, orgId, v, opts, seen, caches.towerCache);

  // ---- contacts and enquiries share the person part
  const name = v("name");
  if (!name) throw new RowError("REQUIRED", "name");
  const phone = normalizePhone(v("phone"));
  if (!phone) throw new RowError("PHONE_INVALID", "phone");
  const email = v("email").toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new RowError("EMAIL_INVALID", "email");
  const localeCell = v("preferredLocale").toLowerCase();
  if (localeCell && !isSupportedLocale(localeCell))
    throw new RowError("LANGUAGE_INVALID", "preferredLocale");
  const types = splitList(v("types")).map((t) => t.toUpperCase());
  if (types.some((t) => !(CONTACT_TYPES as readonly string[]).includes(t))) {
    throw new RowError("TYPE_INVALID", "types");
  }
  const tags = splitList(v("tags"));
  const consent = parseConsentCell(v("consent"));
  if (!consent) throw new RowError("CONSENT_INVALID", "consent");
  const aadhaar = fieldsWithAadhaar({ name, notes: v("notes"), tags, city: v("city") });
  if (aadhaar.length) throw new RowError("AADHAAR_NOT_ALLOWED", aadhaar[0]);
  const owner = await ownerFor(tx, v("ownerEmail"), opts, caches.ownerCache);
  // The project this person enquired about (per row), checked before any write.
  const projectName = projectNameFromCell(v("project"));
  let projectId = projectName ? await findProject(tx, caches.projects, projectName) : null;
  if (projectName && !projectId && !opts.canCreateProjects) {
    throw new RowError("PROJECT_NOT_FOUND", "project");
  }

  let enquiryPurpose = null;
  const requirement: Requirement = {};
  if (opts.kind === "ENQUIRIES") {
    enquiryPurpose = parsePurpose(v("purpose"));
    if (!enquiryPurpose) throw new RowError("PURPOSE_INVALID", "purpose");
    for (const [field, key] of [
      ["budgetMin", "budgetMinMinor"],
      ["budgetMax", "budgetMaxMinor"],
    ] as const) {
      if (!v(field)) continue;
      const amount = parseIndianAmount(v(field));
      if (amount === null) throw new RowError("AMOUNT_INVALID", field);
      const target =
        enquiryPurpose === "RENT"
          ? key === "budgetMinMinor"
            ? "rentMinMinor"
            : "rentMaxMinor"
          : key;
      requirement[target] = amount.toString();
    }
    const unitTypes = splitList(v("unitTypes")).map(parseUnitType);
    if (unitTypes.some((t) => !t)) throw new RowError("UNIT_TYPE_INVALID", "unitTypes");
    if (unitTypes.length)
      requirement.unitTypes = unitTypes as NonNullable<Requirement["unitTypes"]>;
    const localities = splitList(v("localities"));
    if (localities.length) requirement.localities = localities;
    if (v("city")) requirement.cities = [v("city")];
  }

  const key = `phone:${phone}`;
  if (seen.has(key)) throw new RowError("DUPLICATE_IN_FILE", "phone");
  seen.add(key);

  const dupByPhone = await findDuplicateContact(tx, [phone]);
  const dupByEmail =
    !dupByPhone && email
      ? await tx.contactEmail.findFirst({ where: { email }, select: { contactId: true } })
      : null;
  let contactId: string | null = dupByPhone?.contactId ?? dupByEmail?.contactId ?? null;
  let outcome: "created" | "updated" | "skipped" = "created";

  if (contactId) {
    if (opts.duplicateMode === "SKIP") {
      // Not changed, but still part of the list (if the importer may see the contact).
      if (!opts.dryRun && (!dupByPhone || dupByPhone.visible))
        await addToAudience(tx, orgId, opts, contactId);
      return "skipped";
    }
    if (dupByPhone && !dupByPhone.visible) throw new RowError("DUPLICATE_NOT_VISIBLE", "phone");
    if (opts.duplicateMode === "FILL_EMPTY") {
      if (!opts.dryRun)
        await fillEmpty(
          tx,
          orgId,
          contactId,
          { email, city: v("city"), notes: v("notes"), tags, types },
          opts.actor,
        );
      outcome = "updated";
    } else if (dupByPhone) {
      // CREATE_NEW cannot make a second contact with the same phone (unique per company):
      // a contact row is reported; an enquiry row is added to the existing contact.
      if (opts.kind === "CONTACTS") throw new RowError("PHONE_EXISTS", "phone");
      outcome = "updated";
    } else {
      contactId = null; // same email only: a new contact is allowed
    }
  }
  if (opts.dryRun) return outcome;
  if (projectName && !projectId) {
    projectId = await addProject(tx, orgId, caches.projects, projectName, v("city"), opts.actor);
  }

  if (!contactId) {
    const c = await createContact(
      tx,
      orgId,
      {
        name,
        phones: [{ e164: phone, isPrimary: true }],
        emails: email ? [{ email }] : [],
        types,
        tags,
        preferredLocale: localeCell || "en",
        preferredLocaleSource: localeCell ? "IMPORT" : "DEFAULT",
        city: v("city") || null,
        source: "IMPORT",
        notes: v("notes") || null,
        ownerUserId: owner,
        // An explicit "no" in the consent column wins over the company setting.
        consentOnAdd: !v("consent").trim() || consent !== "NONE",
      },
      opts.actor,
    );
    contactId = c.id;
  }
  if (consent !== "NONE") {
    const purposes =
      consent === "MARKETING" ? (["SERVICE", "MARKETING"] as const) : (["SERVICE"] as const);
    for (const purpose of purposes) {
      for (const channel of CONSENT_CHANNELS) {
        await recordConsent(
          tx,
          orgId,
          {
            contactId,
            channel,
            purpose,
            status: "GRANTED",
            source: "CSV import",
            evidence: opts.consentEvidence ?? "",
          },
          opts.actor,
        );
      }
    }
  }
  await addToAudience(tx, orgId, opts, contactId);
  if (opts.kind === "ENQUIRIES") {
    await createEnquiry(
      tx,
      orgId,
      {
        contactId,
        purpose: enquiryPurpose!,
        source: "IMPORT",
        sourceDetail: null,
        ownerUserId: owner,
        channelPartnerFirmId: null,
        requirement,
        projectIds: projectId ? [projectId] : opts.projectId ? [opts.projectId] : [],
        listingIds: [],
      },
      opts.actor,
    );
    if (outcome === "updated") return "updated";
  } else if (projectId) {
    await linkEnquiredProject(tx, orgId, contactId, projectId, owner, opts.actor);
  }
  return outcome;
}

interface ProjectCache {
  /** projectKey(name) -> id, loaded once per batch. */
  byKey: Map<string, string> | null;
  /** City for a project added by the import when the row has none. */
  city: string | null;
}

async function findProject(tx: TenantTx, cache: ProjectCache, name: string) {
  if (!cache.byKey) {
    const all = await tx.project.findMany({ select: { id: true, name: true } });
    cache.byKey = new Map(all.map((p) => [projectKey(p.name), p.id]));
  }
  return cache.byKey.get(projectKey(name)) ?? null;
}

/** Adds a project known only by name (the team completes it later). */
async function addProject(
  tx: TenantTx,
  orgId: string,
  cache: ProjectCache,
  name: string,
  rowCity: string,
  actor: EventActor,
): Promise<string> {
  if (cache.city === null) {
    const s = await tx.advisorSettings.findUnique({ where: { organizationId: orgId } });
    cache.city = s?.serviceCities[0] ?? "";
  }
  const p = await tx.project.create({
    data: {
      organizationId: orgId,
      name,
      city: rowCity || cache.city || "Not set",
      // Imported leads name projects the company sells for, not ones it builds.
      relationship: "REPRESENTED",
    },
  });
  await emitEvent(tx, {
    type: "project.created",
    organizationId: orgId,
    payload: { projectId: p.id },
    actor,
  });
  cache.byKey?.set(projectKey(name), p.id);
  return p.id;
}

/**
 * A contact row with a project: the person's latest enquiry gets that project as an interest,
 * or, without an enquiry, a new buying enquiry is opened for it (the purpose is only assumed:
 * the advisor still asks). The advisor names this project when it calls.
 */
export async function linkEnquiredProject(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  projectId: string,
  ownerUserId: string | null,
  actor: EventActor,
): Promise<"linked" | "opened" | "already"> {
  const latest = await tx.enquiry.findFirst({
    where: { contactId },
    orderBy: { createdAt: "desc" },
    include: { interests: { select: { projectId: true } } },
  });
  if (!latest) {
    await createEnquiry(
      tx,
      orgId,
      {
        contactId,
        purpose: "BUY_SELF_USE",
        purposeConfirmed: false,
        source: "IMPORT",
        sourceDetail: null,
        ownerUserId,
        channelPartnerFirmId: null,
        requirement: {},
        projectIds: [projectId],
        listingIds: [],
      },
      actor,
    );
    return "opened";
  }
  if (latest.interests.some((i) => i.projectId === projectId)) return "already";
  await tx.enquiryInterest.create({
    data: { organizationId: orgId, enquiryId: latest.id, projectId },
  });
  return "linked";
}

async function addToAudience(
  tx: TenantTx,
  orgId: string,
  opts: ImportOptions,
  contactId: string,
): Promise<void> {
  if (!opts.audienceId) return;
  await tx.audienceMember.createMany({
    data: [{ organizationId: orgId, audienceId: opts.audienceId, contactId }],
    skipDuplicates: true,
  });
}

async function fillEmpty(
  tx: TenantTx,
  orgId: string,
  contactId: string,
  incoming: { email: string; city: string; notes: string; tags: string[]; types: string[] },
  actor: EventActor,
) {
  const c = await tx.contact.findUniqueOrThrow({
    where: { id: contactId },
    include: { emails: true },
  });
  const changed: string[] = [];
  const data: { city?: string; notes?: string; tags?: string[]; types?: string[] } = {};
  if (!c.city && incoming.city) {
    data.city = incoming.city;
    changed.push("city");
  }
  if (!c.notes && incoming.notes) {
    data.notes = incoming.notes;
    changed.push("notes");
  }
  const tags = [...new Set([...c.tags, ...incoming.tags])];
  if (tags.length !== c.tags.length) {
    data.tags = tags;
    changed.push("tags");
  }
  const types = [...new Set([...c.types, ...incoming.types])];
  if (types.length !== c.types.length) {
    data.types = types;
    changed.push("types");
  }
  if (changed.length) await tx.contact.update({ where: { id: contactId }, data });
  if (incoming.email && !c.emails.length) {
    await tx.contactEmail.create({
      data: { organizationId: orgId, contactId, email: incoming.email, isPrimary: true },
    });
    changed.push("emails");
  }
  if (changed.length) {
    await emitEvent(tx, {
      type: "contact.updated",
      organizationId: orgId,
      payload: { contactId, changedFields: changed },
      actor,
    });
  }
}

async function processUnitRow(
  tx: TenantTx,
  orgId: string,
  v: (field: string) => string,
  opts: ImportOptions,
  seen: Set<string>,
  towerCache: Map<string, string | null>,
): Promise<"created" | "updated" | "skipped"> {
  if (!opts.projectId) throw new RowError("PROJECT_MISSING");
  const unitNumber = v("unitNumber");
  if (!unitNumber || unitNumber.length > 40) throw new RowError("REQUIRED", "unitNumber");
  const floorText = v("floor");
  const floor = /^-?\d{1,3}$/.test(floorText) ? Number(floorText) : NaN;
  if (Number.isNaN(floor)) throw new RowError("FLOOR_INVALID", "floor");
  const unitType = parseUnitType(v("unitType"));
  if (!unitType) throw new RowError("UNIT_TYPE_INVALID", "unitType");
  let area: number;
  try {
    area = sqftToHundredths(v("carpetAreaSqft"));
  } catch {
    throw new RowError("AREA_INVALID", "carpetAreaSqft");
  }
  if (area <= 0) throw new RowError("AREA_INVALID", "carpetAreaSqft");
  const facing = v("facing") ? parseFacing(v("facing")) : null;
  if (v("facing") && !facing) throw new RowError("FACING_INVALID", "facing");
  const parkingText = v("parkingSlots") || "0";
  if (!/^\d{1,2}$/.test(parkingText)) throw new RowError("PARKING_INVALID", "parkingSlots");
  const statusText = (v("status") || "AVAILABLE").toUpperCase().replace(/[\s-]+/g, "_");
  if (statusText !== "AVAILABLE" && statusText !== "NOT_FOR_SALE") {
    throw new RowError("STATUS_INVALID", "status");
  }
  const towerName = v("tower");
  const key = `unit:${towerName.toLowerCase()}:${unitNumber.toLowerCase()}`;
  if (seen.has(key)) throw new RowError("DUPLICATE_IN_FILE", "unitNumber");
  seen.add(key);

  let towerId: string | null = null;
  if (towerName) {
    const tk = towerName.toLowerCase();
    if (!towerCache.has(tk)) {
      const t = await tx.tower.findFirst({
        where: { projectId: opts.projectId, name: { equals: towerName, mode: "insensitive" } },
      });
      towerCache.set(tk, t?.id ?? null);
    }
    towerId = towerCache.get(tk) ?? null;
    if (!towerId && !opts.dryRun) {
      const t = await tx.tower.create({
        data: { organizationId: orgId, projectId: opts.projectId, name: towerName },
      });
      await emitEvent(tx, {
        type: "tower.saved",
        organizationId: orgId,
        payload: { towerId: t.id, projectId: opts.projectId },
        actor: opts.actor,
      });
      towerId = t.id;
      towerCache.set(tk, t.id);
    }
  }
  const existing =
    towerId || !towerName
      ? await tx.unit.findFirst({
          where: {
            projectId: opts.projectId,
            towerId,
            unitNumber: { equals: unitNumber, mode: "insensitive" },
          },
        })
      : null;
  if (existing) {
    if (opts.duplicateMode === "SKIP") return "skipped";
    if (opts.duplicateMode === "CREATE_NEW") throw new RowError("UNIT_EXISTS", "unitNumber");
    if (!opts.dryRun) {
      const data: { facing?: typeof facing; parkingSlots?: number } = {};
      if (!existing.facing && facing) data.facing = facing;
      if (existing.parkingSlots === 0 && Number(parkingText) > 0)
        data.parkingSlots = Number(parkingText);
      if (Object.keys(data).length) {
        await tx.unit.update({ where: { id: existing.id }, data });
        await emitEvent(tx, {
          type: "unit.updated",
          organizationId: orgId,
          payload: { unitId: existing.id, changedFields: Object.keys(data) },
          actor: opts.actor,
        });
      }
    }
    return "updated";
  }
  if (opts.dryRun) return "created";
  const u = await tx.unit.create({
    data: {
      organizationId: orgId,
      projectId: opts.projectId,
      towerId,
      unitNumber,
      floor,
      unitType,
      carpetAreaHundredths: area,
      facing,
      parkingSlots: Number(parkingText),
      status: statusText,
    },
  });
  await emitEvent(tx, {
    type: "unit.created",
    organizationId: orgId,
    payload: { unitId: u.id, projectId: opts.projectId },
    actor: opts.actor,
  });
  return "created";
}

// 40 rows keeps each batch well under Prisma's 15s interactive transaction timeout.
export const IMPORT_BATCH_SIZE = 40;
export const IMPORT_MAX_STORED_ERRORS = 1000;

/**
 * Runs a confirmed import job in batches (worker). Each batch is its own transaction acting as
 * the person who uploaded the file (their record scope applies), and moves `processedRows`
 * forward together with its writes, so a retry continues where the last run stopped.
 * Returns false if there was nothing to do (already finished, or not confirmed).
 */
export async function processImportJob(db: Db, orgId: string, jobId: string): Promise<boolean> {
  const job = await db.withOrg(orgId, (tx) => tx.importJob.findUnique({ where: { id: jobId } }));
  if (!job || (job.status !== "QUEUED" && job.status !== "RUNNING")) return false;
  const member = await db.withOrg(orgId, (tx) =>
    tx.membership.findFirst({ where: { userId: job.userId, status: "ACTIVE" } }),
  );
  const fail = async (error: string) =>
    db.withOrg(orgId, async (tx) => {
      await tx.importJob.update({
        where: { id: jobId },
        data: { status: "FAILED", content: null, errors: [{ row: 0, error }] },
      });
    });
  if (!member) {
    await fail("IMPORTER_NOT_ACTIVE");
    return true;
  }
  const { rows } = parseCsvWithHeaders(job.content ?? "");
  const actor: EventActor = { type: "USER", userId: job.userId, label: "CSV import" };
  const opts: ImportOptions = {
    kind: job.kind,
    mapping: job.mapping as Record<string, string>,
    duplicateMode: job.duplicateMode,
    consentEvidence: job.consentEvidence,
    projectId: job.projectId,
    audienceId: job.audienceId,
    dryRun: false,
    actor,
    userId: job.userId,
    canAssign: hasPermission(member.role, "crm.assign"),
    canCreateProjects: hasPermission(member.role, "properties.edit"),
  };
  await db.withOrg(orgId, (tx) =>
    tx.importJob.update({
      where: { id: jobId },
      data: { status: "RUNNING", totalRows: rows.length },
    }),
  );
  const seen = new Set<string>();
  let start = job.processedRows;
  try {
    while (start < rows.length) {
      const batch = rows.slice(start, start + IMPORT_BATCH_SIZE);
      const from = start;
      await db.withMember({ orgId, userId: job.userId }, async (tx) => {
        const r = await runImportRows(tx, orgId, batch, from + 2, opts, seen);
        const current = await tx.importJob.findUniqueOrThrow({ where: { id: jobId } });
        if (current.processedRows !== from) throw new Error("import progress moved");
        const errors = [...((current.errors as unknown as ImportRowError[]) ?? []), ...r.errors];
        await tx.importJob.update({
          where: { id: jobId },
          data: {
            processedRows: from + batch.length,
            createdCount: { increment: r.created },
            updatedCount: { increment: r.updated },
            skippedCount: { increment: r.skipped },
            failedCount: { increment: r.errors.length },
            errors: errors.slice(0, IMPORT_MAX_STORED_ERRORS) as unknown as object[],
          },
        });
      });
      start += batch.length;
    }
  } catch (error) {
    await fail("IMPORT_STOPPED");
    throw error;
  }
  await db.withOrg(orgId, async (tx) => {
    const done = await tx.importJob.update({
      where: { id: jobId },
      data: { status: "DONE", content: null },
    });
    await emitEvent(tx, {
      type: "import.completed",
      organizationId: orgId,
      payload: {
        importJobId: jobId,
        created: done.createdCount,
        updated: done.updatedCount,
        skipped: done.skippedCount,
        failed: done.failedCount,
      },
      actor,
      idempotencyKey: `import.completed:${jobId}`,
    });
    if (job.kind === "UNITS" && job.projectId) {
      await emitEvent(tx, {
        type: "units.imported",
        organizationId: orgId,
        payload: { projectId: job.projectId, count: done.createdCount, importJobId: jobId },
        actor,
        idempotencyKey: `units.imported:${jobId}`,
      });
    }
  });
  return true;
}
