/**
 * Deadlines: the one home for "what is due when" (instalments, registration, TDS, possession,
 * loan expiry, rent terms). They come only from confirmed fields, the booking's frozen payment
 * schedule and recorded events, never from a value a person has not confirmed (the database
 * double-checks it). Every deadline has a sourceKey, so running anything twice makes no second one.
 *
 * Reminders: this module reminds the TEAM only (in-app, one per deadline and day count). Buyers
 * are reminded only by the "Payment reminders" journey, which reads these same deadlines, so a
 * buyer never gets two reminders for one instalment.
 */
import { emitEvent, type EventActor, notifyUser, type TenantTx } from "@eigen/db";
import {
  addDaysTo,
  addMonthsClamped,
  calendarDateFromDb,
  calendarDate,
  calendarDateToDb,
  deadlineStatusOn,
  hasPermission,
  type LegalRuleVersion,
  namesOn,
  registrationDueDate,
  reminderDueToday,
  rentNoticeDate,
  ruleVersionOn,
  tdsApplies,
  tdsCertificateDueDate,
  tdsDepositDueDate,
  todayIn,
} from "@eigen/shared";
import type { Deadline, DeadlineKind, ExtractedField, Prisma } from "@prisma/client";
import { DOCUMENT_ACTOR } from "./pipeline.ts";

type Title = { en: string; hi: string };

/** "YYYY-MM-DD" (checked) to the Date Prisma writes into a DATE column. */
const toDb = (date: string) => calendarDateToDb(calendarDate(date));

const labelOf = (v: unknown, lang: "en" | "hi"): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const rec = v as Record<string, unknown>;
    if (typeof rec[lang] === "string") return rec[lang];
    if (typeof rec.en === "string") return rec.en;
  }
  return "";
};

const TITLES: Record<DeadlineKind, (x: Record<string, unknown>) => Title> = {
  INSTALMENT: (x) => ({
    en: `Instalment: ${labelOf(x.name, "en")}`,
    hi: `किस्त: ${labelOf(x.name, "hi")}`,
  }),
  TDS_DEPOSIT: (x) => ({
    en: `Deposit TDS (${x.form ?? "Form 141"})`,
    hi: `TDS जमा करें (${x.form ?? "Form 141"})`,
  }),
  TDS_CERTIFICATE: (x) => ({
    en: `TDS certificate to the seller (${x.form ?? "Form 132"})`,
    hi: `विक्रेता को TDS प्रमाणपत्र (${x.form ?? "Form 132"})`,
  }),
  REGISTRATION: () => ({
    en: "Present the agreement for registration",
    hi: "अनुबंध पंजीकरण के लिए प्रस्तुत करें",
  }),
  POSSESSION: () => ({ en: "Possession due", hi: "कब्ज़ा देय" }),
  LOAN_SANCTION_EXPIRY: () => ({ en: "Loan sanction expires", hi: "ऋण स्वीकृति समाप्त" }),
  RENT_LOCK_IN_END: () => ({ en: "Rent lock-in ends", hi: "किराया लॉक-इन समाप्त" }),
  RENT_NOTICE: () => ({ en: "Last day to give notice", hi: "नोटिस देने का अंतिम दिन" }),
  RENT_RENEWAL: () => ({ en: "Rent agreement ends (renewal)", hi: "किराया अनुबंध समाप्त (नवीनीकरण)" }),
  OTHER: (x) => ({ en: labelOf(x.en, "en") || "Due", hi: labelOf(x.hi, "hi") || "देय" }),
};

export interface DeadlineInput {
  kind: DeadlineKind;
  sourceKey: string;
  source: "DOCUMENT_FIELD" | "LEGAL_RULE" | "PAYMENT_SCHEDULE" | "MANUAL";
  dueDate: string | null;
  waitingFor?: { trigger: string; offsetDays: number } | null;
  title?: Title;
  titleValues?: Record<string, string>;
  rule?: { code: string; version: number; inputs: Record<string, unknown> } | null;
  dealId?: string | null;
  bookingId?: string | null;
  contactId?: string | null;
  documentId?: string | null;
  fieldId?: string | null;
  scheduleIndex?: number | null;
  amountMinor?: bigint | null;
  clauseQuote?: string | null;
  ownerUserId?: string | null;
  audience?: "INTERNAL" | "BUYER";
}

/** Creates a deadline once (same sourceKey: the existing one is returned, unchanged). */
export async function upsertDeadline(
  tx: TenantTx,
  orgId: string,
  input: DeadlineInput,
  actor: EventActor = DOCUMENT_ACTOR,
): Promise<{ deadline: Deadline; created: boolean }> {
  const existing = await tx.deadline.findFirst({ where: { sourceKey: input.sourceKey } });
  if (existing) return { deadline: existing, created: false };
  const today = todayIn("Asia/Kolkata");
  const deadline = await tx.deadline.create({
    data: {
      organizationId: orgId,
      kind: input.kind,
      title: input.title ?? TITLES[input.kind](input.titleValues ?? {}),
      dueDate: input.dueDate ? toDb(input.dueDate) : null,
      waitingFor: input.waitingFor ?? undefined,
      source: input.source,
      ruleCode: input.rule?.code ?? null,
      ruleVersion: input.rule?.version ?? null,
      ruleInputs: (input.rule?.inputs as Prisma.InputJsonValue) ?? undefined,
      sourceKey: input.sourceKey,
      dealId: input.dealId ?? null,
      bookingId: input.bookingId ?? null,
      contactId: input.contactId ?? null,
      documentId: input.documentId ?? null,
      fieldId: input.fieldId ?? null,
      scheduleIndex: input.scheduleIndex ?? null,
      amountMinor: input.amountMinor ?? null,
      clauseQuote: input.clauseQuote ?? null,
      ownerUserId: input.ownerUserId ?? null,
      audience: input.audience ?? "INTERNAL",
      status: input.dueDate ? deadlineStatusOn(input.dueDate, today) : "UPCOMING",
    },
  });
  await emitEvent(tx, {
    type: "deadline.created",
    organizationId: orgId,
    payload: { deadlineId: deadline.id, kind: deadline.kind },
    actor,
    entity: { type: "deadline", id: deadline.id },
  });
  return { deadline, created: true };
}

/** Marks open deadlines done (with what proved it). Already-closed ones are left alone. */
export async function completeDeadlines(
  tx: TenantTx,
  orgId: string,
  where: Prisma.DeadlineWhereInput,
  proof: { kind: "PAYMENT" | "DOCUMENT" | "NOTE" | "EVENT"; id?: string; note?: string },
  userId: string | null = null,
  actor: EventActor = DOCUMENT_ACTOR,
) {
  const open = await tx.deadline.findMany({
    where: { ...where, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
  });
  for (const d of open) {
    const done = await tx.deadline.updateMany({
      where: { id: d.id, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
      data: {
        status: "DONE",
        completedAt: new Date(),
        completedByUserId: userId,
        completionProof: proof,
      },
    });
    if (!done.count) continue;
    await emitEvent(tx, {
      type: "deadline.completed",
      organizationId: orgId,
      payload: { deadlineId: d.id, kind: d.kind, how: proof.kind },
      actor,
      entity: { type: "deadline", id: d.id },
    });
  }
  return open.length;
}

/** Relative deadlines of a deal waiting for this trigger get their date now. */
export async function resolveWaiting(
  tx: TenantTx,
  dealId: string,
  trigger: string,
  onDate: string,
) {
  const waiting = await tx.deadline.findMany({
    where: { dealId, dueDate: null, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
  });
  const today = todayIn("Asia/Kolkata");
  let n = 0;
  for (const d of waiting) {
    const w = d.waitingFor as { trigger?: string; offsetDays?: number } | null;
    if (w?.trigger !== trigger) continue;
    const due = addDaysTo(onDate, w.offsetDays ?? 0);
    await tx.deadline.update({
      where: { id: d.id },
      data: { dueDate: toDb(due), status: deadlineStatusOn(due, today) },
    });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ legal rules

async function ruleOn(tx: TenantTx, code: string, onDate: string) {
  const rows = await tx.legalRule.findMany({ where: { code } });
  const versions = rows.map((r) => ({
    ...r,
    effectiveFrom: calendarDateFromDb(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? calendarDateFromDb(r.effectiveTo) : null,
    parameters: (r.parameters ?? {}) as Record<string, unknown>,
    names: (r.names ?? []) as LegalRuleVersion["names"],
  }));
  return ruleVersionOn(versions, code, onDate);
}

// ------------------------------------------------------------------ bookings

interface ScheduleLine {
  position?: number;
  name?: string;
  amountMinor?: string | null;
  dueDate?: string | null;
  dueRule?: string | null;
  stageName?: string | null;
}

async function dealOwner(tx: TenantTx, dealId: string | null) {
  if (!dealId) return null;
  const deal = await tx.deal.findUnique({ where: { id: dealId }, select: { ownerUserId: true } });
  return deal?.ownerUserId ?? null;
}

/**
 * A new booking: each line of its frozen payment schedule becomes a buyer instalment deadline
 * (lines without a date wait for their stage). Running it twice changes nothing.
 */
export async function deadlinesForBooking(tx: TenantTx, orgId: string, bookingId: string) {
  const b = await tx.booking.findUnique({ where: { id: bookingId } });
  if (!b || b.status !== "ACTIVE") return 0;
  const owner = await dealOwner(tx, b.dealId);
  const lines = (b.paymentSchedule ?? []) as unknown as ScheduleLine[];
  const rule = await ruleOn(tx, "RERA_S19_INSTALMENTS", calendarDateFromDb(b.bookingDate));
  let n = 0;
  for (const [i, line] of lines.entries()) {
    const index = line.position ?? i;
    const paid = await tx.bookingPayment.count({ where: { bookingId, scheduleIndex: index } });
    const { created } = await upsertDeadline(tx, orgId, {
      kind: "INSTALMENT",
      source: "PAYMENT_SCHEDULE",
      sourceKey: `booking:${bookingId}:instalment:${index}`,
      dueDate: line.dueDate ?? null,
      waitingFor: line.dueDate
        ? null
        : { trigger: "CONSTRUCTION_STAGE", offsetDays: 0, stage: line.stageName ?? line.dueRule },
      titleValues: { name: line.name ?? `#${index + 1}` },
      rule: rule ? { code: rule.code, version: rule.version, inputs: { index } } : null,
      dealId: b.dealId,
      bookingId,
      contactId: b.applicantContactIds[0] ?? null,
      scheduleIndex: index,
      amountMinor: line.amountMinor ? BigInt(line.amountMinor) : null,
      ownerUserId: owner,
      audience: "BUYER",
    } as DeadlineInput);
    if (created) n++;
    if (paid) {
      await completeDeadlines(
        tx,
        orgId,
        { sourceKey: `booking:${bookingId}:instalment:${index}` },
        { kind: "PAYMENT" },
      );
    }
  }
  await resolveWaiting(tx, b.dealId, "BOOKING", calendarDateFromDb(b.bookingDate));
  return n;
}

const bookingTotal = (b: { costSheet: unknown }) => {
  const total = (b.costSheet as { totalMinor?: string } | null)?.totalMinor;
  return total ? BigInt(total) : 0n;
};

/**
 * A payment was recorded: its instalment is done; for a property of ₹50 lakh or more the TDS
 * deposit and certificate deadlines follow (rule version by the payment date); and if more than
 * 10% is paid with no confirmed agreement for sale, the team is told (RERA s.13).
 */
export async function onPaymentRecorded(tx: TenantTx, orgId: string, bookingPaymentId: string) {
  const p = await tx.bookingPayment.findUnique({ where: { id: bookingPaymentId } });
  if (!p) return;
  const b = await tx.booking.findUnique({ where: { id: p.bookingId } });
  if (!b) return;
  const paidOn = calendarDateFromDb(p.paidOn);
  if (p.scheduleIndex !== null) {
    await completeDeadlines(
      tx,
      orgId,
      { bookingId: b.id, kind: "INSTALMENT", scheduleIndex: p.scheduleIndex },
      { kind: "PAYMENT", id: p.id },
      p.recordedByUserId,
    );
  }
  const owner = await dealOwner(tx, b.dealId);
  const total = bookingTotal(b);

  const tds = await ruleOn(tx, "TDS_PROPERTY_1PCT", paidOn);
  if (tds && total > 0n) {
    const params = tds.parameters as {
      thresholdMinor?: string;
      ratePercent?: number;
      depositDaysAfterMonthEnd?: number;
      certificateDaysAfterDue?: number;
    };
    if (tdsApplies(total, BigInt(params.thresholdMinor ?? "500000000"))) {
      const names = namesOn(tds, paidOn) ?? {};
      const depositDue = tdsDepositDueDate(paidOn, params.depositDaysAfterMonthEnd ?? 30);
      const tdsAmount = (p.amountMinor * BigInt(params.ratePercent ?? 1) + 50n) / 100n;
      const inputs = { paymentId: p.id, paidOn, amountMinor: p.amountMinor.toString(), ...names };
      await upsertDeadline(tx, orgId, {
        kind: "TDS_DEPOSIT",
        source: "LEGAL_RULE",
        sourceKey: `payment:${p.id}:tds-deposit`,
        dueDate: depositDue,
        titleValues: { form: String(names.depositForm ?? "Form 141") },
        rule: { code: tds.code, version: tds.version, inputs },
        dealId: b.dealId,
        bookingId: b.id,
        contactId: b.applicantContactIds[0] ?? null,
        amountMinor: tdsAmount,
        ownerUserId: owner,
      });
      await upsertDeadline(tx, orgId, {
        kind: "TDS_CERTIFICATE",
        source: "LEGAL_RULE",
        sourceKey: `payment:${p.id}:tds-certificate`,
        dueDate: tdsCertificateDueDate(depositDue, params.certificateDaysAfterDue ?? 15),
        titleValues: { form: String(names.certificateForm ?? "Form 132") },
        rule: { code: tds.code, version: tds.version, inputs },
        dealId: b.dealId,
        bookingId: b.id,
        contactId: b.applicantContactIds[0] ?? null,
        ownerUserId: owner,
      });
    }
  }

  // RERA s.13: more than 10% taken before a written agreement for sale.
  const rera = await ruleOn(tx, "RERA_S13_ADVANCE_10PCT", paidOn);
  if (rera && total > 0n) {
    const paid = await tx.bookingPayment.aggregate({
      where: { bookingId: b.id },
      _sum: { amountMinor: true },
    });
    const sum = paid._sum.amountMinor ?? 0n;
    const threshold = Number(
      (rera.parameters as { thresholdPercent?: number }).thresholdPercent ?? 10,
    );
    const agreement = await confirmedAgreement(tx, b.dealId);
    if (!agreement && sum * 100n > total * BigInt(threshold)) {
      await raiseCheck(tx, orgId, {
        code: "RERA_S13_ADVANCE_OVER_10PCT",
        dealId: b.dealId,
        dedupeKey: `rera13:${b.id}`,
        details: {
          paidMinor: sum.toString(),
          totalMinor: total.toString(),
          thresholdPercent: threshold,
          rule: { code: rera.code, version: rera.version },
        },
      });
    }
  }
}

async function confirmedAgreement(tx: TenantTx, dealId: string) {
  return tx.document.findFirst({
    where: {
      dealId,
      type: "AGREEMENT_FOR_SALE",
      status: "READY",
      fields: { some: { status: { in: ["CONFIRMED", "EDITED"] } } },
    },
    select: { id: true },
  });
}

/** A problem a person must look at (one per dedupeKey; never silently fixed). */
export async function raiseCheck(
  tx: TenantTx,
  orgId: string,
  input: {
    code: string;
    dealId?: string | null;
    documentId?: string | null;
    dedupeKey: string;
    details: Record<string, unknown>;
  },
) {
  const existing = await tx.documentCheck.findFirst({ where: { dedupeKey: input.dedupeKey } });
  if (existing) return existing;
  const check = await tx.documentCheck.create({
    data: {
      organizationId: orgId,
      code: input.code,
      dealId: input.dealId ?? null,
      documentId: input.documentId ?? null,
      dedupeKey: input.dedupeKey,
      details: input.details as Prisma.InputJsonValue,
    },
  });
  await emitEvent(tx, {
    type: "check.failed",
    organizationId: orgId,
    payload: { checkId: check.id, code: check.code, dealId: check.dealId },
    actor: DOCUMENT_ACTOR,
    entity: { type: "document_check", id: check.id },
  });
  return check;
}

/** Possession recorded: the possession deadline is done; a missing OC is flagged for a person. */
export async function onPossessionRecorded(tx: TenantTx, orgId: string, bookingId: string) {
  const b = await tx.booking.findUnique({ where: { id: bookingId } });
  if (!b?.possessionOn) return;
  const on = calendarDateFromDb(b.possessionOn);
  await completeDeadlines(
    tx,
    orgId,
    { dealId: b.dealId, kind: "POSSESSION" },
    { kind: "EVENT", note: "possession recorded" },
  );
  await resolveWaiting(tx, b.dealId, "POSSESSION", on);
  const oc = await tx.document.count({
    where: { dealId: b.dealId, type: "OCCUPANCY_CERTIFICATE", status: "READY" },
  });
  if (!oc) {
    await raiseCheck(tx, orgId, {
      code: "POSSESSION_WITHOUT_OC",
      dealId: b.dealId,
      dedupeKey: `possession-oc:${b.id}`,
      details: { possessionOn: on },
    });
  }
}

// ------------------------------------------------------------------ confirmed fields

type DocLinks = {
  id: string;
  type: string;
  dealId: string | null;
  bookingId: string | null;
  contactId: string | null;
};

async function siblings(tx: TenantTx, documentId: string) {
  const all = await tx.extractedField.findMany({
    where: { documentId, status: { in: ["CONFIRMED", "EDITED"] } },
  });
  return (key: string) => all.find((f) => f.key === key) ?? null;
}

/**
 * A person confirmed (or edited) a field: the deadlines and records it feeds are created now,
 * in the same transaction. Only confirmed values are used.
 */
export async function applyConfirmedField(
  tx: TenantTx,
  orgId: string,
  field: ExtractedField,
  userId: string,
) {
  if (field.status !== "CONFIRMED" && field.status !== "EDITED") return;
  const doc = (await tx.document.findUnique({
    where: { id: field.documentId },
    select: { id: true, type: true, dealId: true, bookingId: true, contactId: true },
  })) as DocLinks | null;
  if (!doc) return;
  const actor: EventActor = { type: "USER", userId };
  const owner = (await dealOwner(tx, doc.dealId)) ?? userId;
  const booking =
    doc.bookingId || doc.dealId
      ? await tx.booking.findFirst({
          where: doc.bookingId ? { id: doc.bookingId } : { dealId: doc.dealId!, status: "ACTIVE" },
        })
      : null;
  const get = await siblings(tx, doc.id);
  const date = (f: ExtractedField | null) =>
    f && f.valueType === "DATE" ? (f.value as string) : null;
  const num = (f: ExtractedField | null) =>
    f && typeof f.value === "number" ? (f.value as number) : null;
  const base = {
    source: "DOCUMENT_FIELD" as const,
    fieldId: field.id,
    documentId: doc.id,
    dealId: doc.dealId,
    bookingId: booking?.id ?? doc.bookingId,
    contactId: doc.contactId,
    ownerUserId: owner,
  };
  const relative = (f: ExtractedField) =>
    f.valueType === "RELATIVE_DATE" ? (f.value as { trigger: string; offsetDays: number }) : null;
  const key = `${doc.type}.${field.key}`;

  switch (key) {
    case "AGREEMENT_FOR_SALE.executionDate":
    case "SALE_DEED.executionDate": {
      const exec = date(field);
      if (!exec) return;
      if (doc.dealId) await resolveWaiting(tx, doc.dealId, "AGREEMENT_EXECUTION", exec);
      if (booking?.registeredOn) return;
      const rule = await ruleOn(tx, "REGISTRATION_S23_FOUR_MONTHS", exec);
      const months = Number((rule?.parameters as { months?: number })?.months ?? 4);
      await upsertDeadline(
        tx,
        orgId,
        {
          ...base,
          kind: "REGISTRATION",
          sourceKey: `field:${field.id}:registration`,
          dueDate: registrationDueDate(exec, months),
          rule: rule
            ? { code: rule.code, version: rule.version, inputs: { executionDate: exec } }
            : null,
        },
        actor,
      );
      return;
    }
    case "AGREEMENT_FOR_SALE.possessionDate":
    case "AGREEMENT_FOR_SALE.gracePeriod": {
      const p = get("possessionDate");
      if (!p) return;
      const grace = num(get("gracePeriod")) ?? 0;
      const rule = await ruleOn(tx, "RERA_S18_POSSESSION", todayIn("Asia/Kolkata"));
      const rel = relative(p);
      const due = date(p) ? addMonthsClamped(date(p)!, grace) : null;
      if (!due && !rel) return;
      // One possession deadline per agreement; a later grace confirmation updates its date.
      const sourceKey = `document:${doc.id}:possession`;
      const { deadline, created } = await upsertDeadline(
        tx,
        orgId,
        {
          ...base,
          fieldId: p.id,
          kind: "POSSESSION",
          sourceKey,
          dueDate: due,
          waitingFor: due ? null : rel,
          clauseQuote: get("delayInterestClause")?.quote ?? null,
          rule: rule
            ? {
                code: rule.code,
                version: rule.version,
                inputs: { possession: p.value, graceMonths: grace },
              }
            : null,
        },
        actor,
      );
      if (!created && due && deadline.status !== "DONE") {
        await tx.deadline.update({
          where: { id: deadline.id },
          data: {
            dueDate: toDb(due),
            status: deadlineStatusOn(due, todayIn("Asia/Kolkata")),
            ruleInputs: { possession: p.value as string, graceMonths: grace },
          },
        });
      }
      return;
    }
    case "LOAN_SANCTION_LETTER.validUntil": {
      const d = date(field);
      if (!d) return;
      const rule = await ruleOn(tx, "LOAN_SANCTION_VALIDITY", d);
      await upsertDeadline(
        tx,
        orgId,
        {
          ...base,
          kind: "LOAN_SANCTION_EXPIRY",
          sourceKey: `field:${field.id}:loan-expiry`,
          dueDate: d,
          rule: rule ? { code: rule.code, version: rule.version, inputs: { validUntil: d } } : null,
        },
        actor,
      );
      return;
    }
    case "RENT_AGREEMENT.endDate":
    case "RENT_AGREEMENT.noticeDays":
    case "RENT_AGREEMENT.lockInMonths":
    case "RENT_AGREEMENT.startDate": {
      const rule = await ruleOn(tx, "RENT_TERMS", todayIn("Asia/Kolkata"));
      const r = rule ? { code: rule.code, version: rule.version, inputs: {} } : null;
      const end = get("endDate");
      const start = get("startDate");
      const notice = get("noticeDays");
      const lockIn = get("lockInMonths");
      if (date(end))
        await upsertDeadline(
          tx,
          orgId,
          {
            ...base,
            fieldId: end!.id,
            kind: "RENT_RENEWAL",
            sourceKey: `document:${doc.id}:rent-renewal`,
            dueDate: date(end),
            rule: r,
          },
          actor,
        );
      if (date(end) && num(notice) !== null)
        await upsertDeadline(
          tx,
          orgId,
          {
            ...base,
            fieldId: notice!.id,
            kind: "RENT_NOTICE",
            sourceKey: `document:${doc.id}:rent-notice`,
            dueDate: rentNoticeDate(date(end)!, num(notice)!),
            rule: r,
          },
          actor,
        );
      if (date(start) && num(lockIn) !== null)
        await upsertDeadline(
          tx,
          orgId,
          {
            ...base,
            fieldId: lockIn!.id,
            kind: "RENT_LOCK_IN_END",
            sourceKey: `document:${doc.id}:rent-lock-in`,
            dueDate: addMonthsClamped(date(start)!, num(lockIn)!),
            rule: r,
          },
          actor,
        );
      return;
    }
    case "DEMAND_LETTER.dueDate": {
      const d = date(field);
      if (!d) return;
      const amount = get("amountDue");
      await upsertDeadline(
        tx,
        orgId,
        {
          ...base,
          kind: "OTHER",
          sourceKey: `field:${field.id}:demand`,
          dueDate: d,
          title: { en: "Demand letter payment due", hi: "माँग पत्र का भुगतान देय" },
          amountMinor: amount?.valueType === "MONEY" ? BigInt(amount.value as string) : null,
        },
        actor,
      );
      if (doc.dealId) await resolveWaiting(tx, doc.dealId, "DEMAND_LETTER", d);
      return;
    }
    case "TDS_CHALLAN.depositedOn":
    case "TDS_CERTIFICATE.issuedOn": {
      if (!doc.dealId) return;
      const kind = doc.type === "TDS_CHALLAN" ? "TDS_DEPOSIT" : "TDS_CERTIFICATE";
      // The earliest open one is closed by this document (never all of them).
      const first = await tx.deadline.findFirst({
        where: { dealId: doc.dealId, kind, status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] } },
        orderBy: { dueDate: "asc" },
      });
      if (first)
        await completeDeadlines(
          tx,
          orgId,
          { id: first.id },
          { kind: "DOCUMENT", id: doc.id },
          userId,
          actor,
        );
      return;
    }
    case "SALE_DEED.registrationNumber":
    case "SALE_DEED.registrationDate": {
      const regDate = date(get("registrationDate"));
      const regNo = get("registrationNumber");
      if (!booking || !regDate || !regNo) return;
      if (!booking.registeredOn) {
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            registeredOn: toDb(regDate),
            registrationNumber: String(regNo.value).slice(0, 100),
          },
        });
        await emitEvent(tx, {
          type: "booking.registered",
          organizationId: orgId,
          payload: { bookingId: booking.id, documentId: doc.id },
          actor,
          entity: { type: "booking", id: booking.id },
        });
      }
      await completeDeadlines(
        tx,
        orgId,
        { dealId: booking.dealId, kind: "REGISTRATION" },
        { kind: "DOCUMENT", id: doc.id },
        userId,
        actor,
      );
      await resolveWaiting(tx, booking.dealId, "REGISTRATION", regDate);
      return;
    }
    case "OCCUPANCY_CERTIFICATE.issuedOn": {
      const d = date(field);
      if (d && doc.dealId) await resolveWaiting(tx, doc.dealId, "OCCUPANCY_CERTIFICATE", d);
      return;
    }
    case "AGREEMENT_FOR_SALE.paymentPlan":
    case "ALLOTMENT_LETTER.paymentPlan": {
      if (!booking) return;
      const row = field.value as {
        label?: string;
        percentBps?: number | null;
        amountMinor?: string | null;
        dueDate?: string | null;
      };
      const lines = (booking.paymentSchedule ?? []) as unknown as Array<
        ScheduleLine & { percentBps?: number }
      >;
      if (!lines.length) {
        // The booking has no schedule of its own: the confirmed plan row (with a date) becomes
        // the buyer's instalment. It is a Deadline like any other, so the payment reminders
        // journey picks it up from the deadline.created event (keyed by deadline: once).
        if (!row.dueDate) return;
        const total = bookingTotal(booking);
        const amount = row.amountMinor
          ? BigInt(row.amountMinor)
          : typeof row.percentBps === "number" && total > 0n
            ? (total * BigInt(row.percentBps)) / 10_000n
            : null;
        await upsertDeadline(
          tx,
          orgId,
          {
            ...base,
            bookingId: booking.id,
            dealId: booking.dealId,
            contactId: booking.applicantContactIds[0] ?? doc.contactId,
            kind: "INSTALMENT",
            sourceKey: `field:${field.id}:instalment`,
            dueDate: row.dueDate,
            titleValues: { name: (row.label ?? "").slice(0, 80) || field.key },
            amountMinor: amount,
            audience: "BUYER",
          },
          actor,
        );
        return;
      }
      // The booking's schedule stays the one home; a difference is shown to a person.
      const match = lines.find(
        (l) =>
          (row.amountMinor && l.amountMinor === row.amountMinor) ||
          (typeof row.percentBps === "number" && l.percentBps === row.percentBps),
      );
      if (!match || (row.dueDate && match.dueDate && row.dueDate !== match.dueDate)) {
        await raiseCheck(tx, orgId, {
          code: "PLAN_DIFFERS_FROM_BOOKING",
          dealId: booking.dealId,
          documentId: doc.id,
          dedupeKey: `plan:${field.id}`,
          details: { fieldId: field.id, row, bookingLine: match ?? null },
        });
      }
      return;
    }
    default:
      return;
  }
}

// ------------------------------------------------------------------ daily job

/** Deadlines to look at today across companies (ids only). */
export function deadlinesToCheck(
  db: { prisma: { $queryRaw: TenantTx["$queryRaw"] } },
  limit = 500,
) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; deadline_id: string }>>`
    SELECT * FROM deadlines_to_check(${limit}::int)`;
}

const REMINDER_TEXT = {
  en: (title: string, days: number, due: string) =>
    days === 0
      ? `Due today: ${title}`
      : `Due in ${days} day${days === 1 ? "" : "s"} (${due}): ${title}`,
  hi: (title: string, days: number, due: string) =>
    days === 0 ? `आज देय: ${title}` : `${days} दिन में देय (${due}): ${title}`,
};
const OVERDUE_TEXT = {
  en: (title: string) => `Overdue: ${title}`,
  hi: (title: string) => `समय-सीमा निकल गई: ${title}`,
};

/**
 * One deadline, today: status from its date (deadline.overdue once), the team reminder for
 * today's day count (one per person, deadline and count), and escalation to the company's
 * managers after the configured days overdue (once). Buyers are not messaged here.
 */
export async function checkDeadline(
  tx: TenantTx,
  orgId: string,
  deadlineId: string,
  now = new Date(),
) {
  const d = await tx.deadline.findUnique({ where: { id: deadlineId } });
  if (!d?.dueDate || !["UPCOMING", "DUE_SOON", "OVERDUE"].includes(d.status)) return;
  const today = todayIn("Asia/Kolkata", now);
  const due = calendarDateFromDb(d.dueDate);
  const status = deadlineStatusOn(due, today);
  const settings = await tx.documentSettings.findFirst();
  if (settings?.mutedKinds.includes(d.kind)) return;
  if (status !== d.status) {
    const moved = await tx.deadline.updateMany({
      where: { id: d.id, status: d.status },
      data: { status },
    });
    if (moved.count && status === "OVERDUE") {
      await emitEvent(tx, {
        type: "deadline.overdue",
        organizationId: orgId,
        payload: { deadlineId: d.id, kind: d.kind },
        actor: DOCUMENT_ACTOR,
        entity: { type: "deadline", id: d.id },
      });
    }
  }
  const title = d.title as Title;
  const org = await tx.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  const tell = async (userId: string, text: Title, dedupeKey: string) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { locale: true } });
    const hi = user?.locale === "hi";
    await notifyUser(tx, {
      organizationId: orgId,
      userId,
      kind: "TASK_DUE",
      title: hi ? text.hi : text.en,
      link: d.dealId ? `/crm/deals/${d.dealId}?tab=deadlines` : `/documents/deadlines`,
      dedupeKey,
      companyName: org?.name,
      locale: user?.locale,
    });
  };
  const days = reminderDueToday(due, today, settings?.reminderDays ?? [7, 3, 1, 0]);
  if (days !== null && d.ownerUserId) {
    await tell(
      d.ownerUserId,
      { en: REMINDER_TEXT.en(title.en, days, due), hi: REMINDER_TEXT.hi(title.hi, days, due) },
      `deadline:${d.id}:${days}`,
    );
  }
  const escalateAfter = settings?.escalateAfterDays ?? 2;
  if (status === "OVERDUE" && !d.escalatedAt && addDaysTo(due, escalateAfter) <= today) {
    const claimed = await tx.deadline.updateMany({
      where: { id: d.id, escalatedAt: null },
      data: { escalatedAt: now },
    });
    if (claimed.count) {
      // Everyone who manages deadlines (a permission, never a role name), plus the owner.
      const members = await tx.membership.findMany({
        where: { status: "ACTIVE" },
        select: { userId: true, role: true },
      });
      const managers = members.filter((m) => hasPermission(m.role, "deadlines.manage"));
      const people = new Set([
        ...managers.map((m) => m.userId),
        ...(d.ownerUserId ? [d.ownerUserId] : []),
      ]);
      for (const userId of people) {
        await tell(
          userId,
          { en: OVERDUE_TEXT.en(title.en), hi: OVERDUE_TEXT.hi(title.hi) },
          `deadline:${d.id}:escalated`,
        );
      }
    }
  }
}
