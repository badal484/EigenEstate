import type { Db } from "@eigen/db";
import { type DocumentDeps, processDocument } from "./pipeline.ts";

/** Documents the worker should run now (new ones, and waiting ones after two quiet minutes). */
export function pendingDocuments(db: Db, limit = 10) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; document_id: string }>>`
    SELECT * FROM documents_pending(${limit}::int)`;
}

/**
 * Claims a document for one worker copy: a new one moves from RECEIVED to QUEUED, a waiting
 * one is touched (its updated_at moves), so other copies leave it alone for two minutes.
 */
export async function claimDocument(db: Db, orgId: string, documentId: string) {
  return db.withOrg(orgId, async (tx) => {
    const fresh = await tx.document.updateMany({
      where: { id: documentId, stage: "RECEIVED" },
      data: { stage: "QUEUED" },
    });
    if (fresh.count) return true;
    const stale = await tx.document.updateMany({
      where: { id: documentId, updatedAt: { lt: new Date(Date.now() - 2 * 60_000) } },
      data: { updatedAt: new Date() },
    });
    return stale.count > 0;
  });
}

/** One pass of the document worker. Each document is claimed first, then processed. */
export async function runDocumentTick(deps: DocumentDeps, limit = 10) {
  const out: Record<string, number> = {};
  for (const row of await pendingDocuments(deps.db, limit)) {
    if (!(await claimDocument(deps.db, row.organization_id, row.document_id))) continue;
    try {
      const outcome = await processDocument(deps, row.organization_id, row.document_id);
      out[outcome] = (out[outcome] ?? 0) + 1;
    } catch (err) {
      deps.logger?.warn({ err, documentId: row.document_id }, "document processing failed");
      out.ERROR = (out.ERROR ?? 0) + 1;
    }
  }
  return out;
}
