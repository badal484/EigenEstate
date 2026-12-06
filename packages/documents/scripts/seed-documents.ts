/**
 * Demo documents (local only), run after the CRM and advisor seeds by `pnpm db:seed`:
 * for each demo company, one deal gets a booking with three instalments (deadlines from its
 * schedule), the document checklists, three SPECIMEN documents read with the FAKE reader and
 * model (agreement, demand letter, partner agreement), the demand letter's values confirmed
 * (a deadline from the document), a hand-added deadline and brokerage terms entered by hand.
 * Nothing is sent. Lives here (not in @eigen/db) because reading is document code.
 * FAKE data only. Safe to run again: skips a company that already has documents.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createDb, encryptionFromEnv } from "@eigen/db";
import { calendarDateToDb, parseEnv, todayIn, workerEnvSchema } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { deadlinesForBooking, upsertDeadline } from "../src/deadlines.ts";
import { setBrokerage } from "../src/brokerage.ts";
import { startChecklists } from "../src/checks.ts";
import { processDocument, receiveDocument } from "../src/pipeline.ts";
import { reviewField } from "../src/review.ts";
import { documentDepsFromEnv } from "../src/setup.ts";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(workerEnvSchema));
if (env.NODE_ENV === "production") {
  console.error("Refusing to seed demo data in production.");
  process.exit(1);
}

const FIXTURES = join(import.meta.dirname, "../../../fixtures/documents");
const COMPANIES = [
  { id: "0a6b1c3e-0000-4000-8000-00000000a001", ownerId: "0a6b1c3e-0000-4000-8000-0000000a0001" },
  { id: "0a6b1c3e-0000-4000-8000-00000000b002", ownerId: "0a6b1c3e-0000-4000-8000-0000000b0002" },
];
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const db = createDb({ url: env.DATABASE_URL });
const deps = documentDepsFromEnv(env, db, encryptionFromEnv(env));
try {
  for (const [i, company] of COMPANIES.entries()) {
    const orgId = company.id;
    const exists = await db.withOrg(orgId, async (tx) =>
      (await tx.organization.count()) ? tx.document.count() : -1,
    );
    if (exists !== 0) {
      console.log(`documents ${orgId}: ${exists < 0 ? "no company" : "exists"}`);
      continue;
    }
    // One deal with a unit becomes booked (with three instalments).
    const setup = await db.withOrg(orgId, async (tx) => {
      const deal = await tx.deal.findFirst({
        where: { contacts: { some: {} } },
        orderBy: { createdAt: "asc" },
        include: { contacts: { where: { isMain: true } } },
      });
      const unit = await tx.unit.findFirst({
        where: { status: "AVAILABLE" },
        orderBy: { unitNumber: "asc" },
      });
      if (!deal || !unit) return null;
      const contactId = deal.contacts[0]?.contactId;
      await tx.unit.update({ where: { id: unit.id }, data: { status: "BOOKED" } });
      await tx.deal.update({ where: { id: deal.id }, data: { unitId: unit.id } });
      const today = todayIn("Asia/Kolkata");
      const booking = await tx.booking.create({
        data: {
          organizationId: orgId,
          reference: `DEMO-BK-${i + 1}`,
          unitId: unit.id,
          dealId: deal.id,
          bookingDate: calendarDateToDb(today),
          bookingAmountMinor: 50000000n,
          costSheet: {
            lines: [],
            subtotalMinor: "1200000000",
            gstMinor: "0",
            totalMinor: "1200000000",
          },
          paymentSchedule: [
            {
              position: 0,
              name: { en: "On agreement" },
              percentBps: 1000,
              amountMinor: "120000000",
              dueRule: "DAYS_AFTER_BOOKING",
              dueDate: addDays(today, 5),
              stageName: null,
            },
            {
              position: 1,
              name: { en: "Plinth" },
              percentBps: 2000,
              amountMinor: "240000000",
              dueRule: "DAYS_AFTER_BOOKING",
              dueDate: addDays(today, 60),
              stageName: "Plinth",
            },
            {
              position: 2,
              name: { en: "On possession" },
              percentBps: 7000,
              amountMinor: "840000000",
              dueRule: "ON_CONSTRUCTION_STAGE",
              dueDate: null,
              stageName: "Possession",
            },
          ],
          applicantContactIds: contactId ? [contactId] : [],
          createdByUserId: company.ownerId,
        },
      });
      await deadlinesForBooking(tx, orgId, booking.id);
      await startChecklists(tx, orgId, booking.id);
      return { dealId: deal.id, bookingId: booking.id };
    });
    if (!setup) {
      console.log(`documents ${orgId}: no deal or unit to use`);
      continue;
    }
    const ids: Record<string, string> = {};
    for (const file of [
      "01-agreement-for-sale-en.pdf",
      "03-demand-letter-en.pdf",
      "07-channel-partner-agreement-en.pdf",
    ]) {
      const doc = await db.withOrg(orgId, (tx) =>
        receiveDocument(deps, tx, {
          orgId,
          bytes: new Uint8Array(readFileSync(join(FIXTURES, file))),
          fileName: file,
          source: "SEED",
          uploadedByUserId: company.ownerId,
          context: { dealId: setup.dealId, bookingId: setup.bookingId },
        }),
      );
      await processDocument(deps, orgId, doc.id);
      ids[file] = doc.id;
    }
    await db.withOrg(orgId, async (tx) => {
      // The demand letter's values are confirmed (its due date becomes a deadline); the
      // agreement and the partner agreement wait in "to review".
      const fields = await tx.extractedField.findMany({
        where: { documentId: ids["03-demand-letter-en.pdf"], status: "PROPOSED" },
      });
      for (const f of fields)
        await reviewField(tx, orgId, f.id, company.ownerId, { action: "ACCEPT" });
      await upsertDeadline(
        tx,
        orgId,
        {
          kind: "OTHER",
          sourceKey: `seed:${setup.dealId}:home-loan-papers`,
          source: "MANUAL",
          dealId: setup.dealId,
          bookingId: setup.bookingId,
          dueDate: addDays(todayIn("Asia/Kolkata"), 10),
          title: {
            en: "Collect home loan papers from the buyer",
            hi: "खरीदार से होम लोन के कागज़ लें",
          },
          audience: "INTERNAL",
          ownerUserId: company.ownerId,
        },
        { type: "USER", userId: company.ownerId },
      );
      await setBrokerage(
        tx,
        orgId,
        setup.dealId,
        {
          source: "MANUAL",
          terms: { rateBps: 200, slabMode: "FLAT_ON_TOTAL", base: "AGREEMENT_VALUE" },
          note: "Demo: 2% agreed with the developer by email (fictional)",
        },
        { type: "USER", userId: company.ownerId },
      );
    });
    console.log(`documents ${orgId}: 3 documents, booking ${setup.bookingId}`);
  }
} finally {
  await db.disconnect();
}
