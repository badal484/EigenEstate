/**
 * Search over documents' MASKED text (Prompt 8): vectors and full text, joined by reciprocal
 * rank. Used by "Ask" for the team and by the advisor's buyer tool; row-level security of the
 * transaction decides what can be found (the advisor sees only a verified buyer's shareable
 * documents).
 */
import type { TenantTx } from "@eigen/db";
import { type EmbeddingAdapter, toVectorLiteral } from "../embeddings/index.ts";

export interface SearchHit {
  chunkId: string;
  documentId: string;
  documentType: string;
  fileName: string;
  page: number;
  content: string;
  score: number;
}

/** Hybrid search inside the transaction's visibility (row-level security decides). */
export async function searchDocuments(
  tx: TenantTx,
  embeddings: EmbeddingAdapter,
  query: string,
  scope: { dealId?: string | null; documentId?: string | null; limit?: number } = {},
): Promise<SearchHit[]> {
  const limit = Math.min(scope.limit ?? 8, 20);
  const [vector] = await embeddings.embed([query], "query");
  const dealId = scope.dealId ?? null;
  const documentId = scope.documentId ?? null;
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      document_id: string;
      page: number;
      content: string;
      type: string;
      file_name: string;
      score: number;
    }>
  >`
    WITH scoped AS (
      SELECT c.id, c.document_id, c.page, c.content, c.embedding, d.type::text AS type, d.file_name
        FROM document_chunks c JOIN documents d ON d.id = c.document_id
       WHERE d.status = 'READY'
         AND (${dealId}::uuid IS NULL OR d.deal_id = ${dealId}::uuid)
         AND (${documentId}::uuid IS NULL OR d.id = ${documentId}::uuid)
    ),
    by_vector AS (
      SELECT id, row_number() OVER (ORDER BY embedding OPERATOR(extensions.<=>) ${toVectorLiteral(vector!)}::extensions.vector) AS r
        FROM scoped WHERE embedding IS NOT NULL
       ORDER BY embedding OPERATOR(extensions.<=>) ${toVectorLiteral(vector!)}::extensions.vector LIMIT 24
    ),
    by_text AS (
      SELECT id, row_number() OVER (
               ORDER BY ts_rank(to_tsvector('simple', content), plainto_tsquery('simple', ${query})) DESC) AS r
        FROM scoped WHERE to_tsvector('simple', content) @@ plainto_tsquery('simple', ${query})
       LIMIT 24
    )
    SELECT s.id, s.document_id, s.page, s.content, s.type, s.file_name,
           (COALESCE(1.0 / (60 + v.r), 0) + COALESCE(1.0 / (60 + t.r), 0))::float8 AS score
      FROM scoped s
      LEFT JOIN by_vector v ON v.id = s.id
      LEFT JOIN by_text t ON t.id = s.id
     WHERE v.id IS NOT NULL OR t.id IS NOT NULL
     ORDER BY score DESC
     LIMIT ${limit}`;
  return rows.map((r) => ({
    chunkId: r.id,
    documentId: r.document_id,
    documentType: r.type,
    fileName: r.file_name,
    page: r.page,
    content: r.content,
    score: r.score,
  }));
}
