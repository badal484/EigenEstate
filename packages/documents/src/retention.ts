/**
 * Retention: when a document's keep-until date passes (identity documents after the company's
 * idRetentionDays, 90 by default), or its deal closed (WON or LOST) more than the company's
 * dealRetentionYears ago (8 by default), its files (original, masked copy, page images), page
 * text, search chunks and fields are deleted together.
 * A small record stays (type, dates, who uploaded it) with the activity history, so the deletion
 * itself can be shown. Running it twice does nothing more.
 */
import type { Db } from "@eigen/db";
import { todayIn } from "@eigen/shared";
import type { DocumentDeps } from "./pipeline.ts";
import { activity } from "./pipeline.ts";

export function retentionDue(db: Db, limit = 100) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; document_id: string }>>`
    SELECT * FROM documents_retention_due(${limit}::int)`;
}

/** Deal documents whose deal closed more than the company's years ago (India date `today`). */
export function dealRetentionDue(db: Db, today: string, limit = 100) {
  return db.prisma.$queryRaw<
    Array<{ organization_id: string; document_id: string; closed_on: Date }>
  >`SELECT * FROM documents_deal_retention_due(${today}::date, ${limit}::int)`;
}

export async function deleteForRetention(
  deps: Pick<DocumentDeps, "db" | "store">,
  orgId: string,
  documentId: string,
  /** Set for deal documents: the day the deal closed (instead of the keep-until date). */
  dealClosedOn?: string,
) {
  const keys = await deps.db.withOrg(orgId, async (tx) => {
    const doc = await tx.document.findUnique({ where: { id: documentId } });
    if (!doc || doc.stage === "DELETED") return null;
    if (!dealClosedOn && !doc.retentionUntil) return null;
    const pages = await tx.documentPage.findMany({
      where: { documentId },
      select: { imageKey: true },
    });
    await tx.documentChunk.deleteMany({ where: { documentId } });
    await tx.documentPage.deleteMany({ where: { documentId } });
    await tx.extractedField.deleteMany({ where: { documentId } });
    await tx.document.update({
      where: { id: documentId },
      data: {
        originalKey: null,
        maskedKey: null,
        retentionUntil: null,
        stage: "DELETED",
        flags: { set: [...new Set([...doc.flags, "RETENTION_DELETED"])] },
      },
    });
    await activity(
      tx,
      doc,
      "RETENTION_DELETED",
      dealClosedOn
        ? { reason: "DEAL_CLOSED", dealClosedOn }
        : { reason: "KEEP_UNTIL", retentionUntil: doc.retentionUntil },
    );
    const keys = [doc.originalKey, doc.maskedKey, ...pages.map((p) => p.imageKey)].filter(
      (k): k is string => !!k,
    );
    // A split part shares its parent's files: keep any file another record still uses.
    const used = new Set<string>();
    for (const key of keys) {
      const elsewhere =
        (await tx.document.count({
          where: { id: { not: documentId }, OR: [{ maskedKey: key }, { originalKey: key }] },
        })) +
        (await tx.documentPage.count({
          where: { imageKey: key, documentId: { not: documentId } },
        }));
      if (elsewhere) used.add(key);
    }
    return keys.filter((k) => !used.has(k));
  });
  // Files go after the record says so (a failed removal is retried by storage cleanup, and
  // nothing can read them any more: the keys are gone from the record).
  for (const key of new Set(keys ?? [])) await deps.store.remove(key).catch(() => undefined);
  return keys !== null;
}

/** The nightly retention pass (keep-until dates, then closed deals). `now` moves in tests. */
export async function runRetention(
  deps: Pick<DocumentDeps, "db" | "store">,
  options: { limit?: number; now?: Date } = {},
) {
  const limit = options.limit ?? 100;
  let deleted = 0;
  for (const row of await retentionDue(deps.db, limit)) {
    if (await deleteForRetention(deps, row.organization_id, row.document_id)) deleted++;
  }
  const today = todayIn("Asia/Kolkata", options.now ?? new Date());
  for (const row of await dealRetentionDue(deps.db, today, limit)) {
    const closedOn = row.closed_on.toISOString().slice(0, 10);
    if (await deleteForRetention(deps, row.organization_id, row.document_id, closedOn)) deleted++;
  }
  return deleted;
}
