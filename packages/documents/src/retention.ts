/**
 * Retention: when a document's keep-until date passes (identity documents after the company's
 * idRetentionDays, 90 by default), its files, page text, search chunks and fields are deleted.
 * A small record stays (type, dates, who uploaded it) with the activity history, so the deletion
 * itself can be shown. Running it twice does nothing more.
 */
import type { Db } from "@eigen/db";
import type { DocumentDeps } from "./pipeline.ts";
import { activity } from "./pipeline.ts";

export function retentionDue(db: Db, limit = 100) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; document_id: string }>>`
    SELECT * FROM documents_retention_due(${limit}::int)`;
}

export async function deleteForRetention(
  deps: Pick<DocumentDeps, "db" | "store">,
  orgId: string,
  documentId: string,
) {
  const keys = await deps.db.withOrg(orgId, async (tx) => {
    const doc = await tx.document.findUnique({ where: { id: documentId } });
    if (!doc || !doc.retentionUntil) return null;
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
    await activity(tx, doc, "RETENTION_DELETED", { retentionUntil: doc.retentionUntil });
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

export async function runRetention(deps: Pick<DocumentDeps, "db" | "store">, limit = 100) {
  let deleted = 0;
  for (const row of await retentionDue(deps.db, limit)) {
    if (await deleteForRetention(deps, row.organization_id, row.document_id)) deleted++;
  }
  return deleted;
}
