import { createHash } from "node:crypto";
import type { TenantTx } from "@eigen/db";
import { formatCalendarDate } from "@eigen/shared";
import { type EmbeddingAdapter, toVectorLiteral } from "../embeddings/index.ts";
import { chunkPages } from "./chunk.ts";
import { ExtractError, type ExtractedPage, extractText } from "./extract.ts";

export * from "./chunk.ts";
export * from "./extract.ts";

export interface KnowledgePassage {
  chunkId: string;
  sourceId: string;
  title: string;
  kind: string;
  page: number | null;
  content: string;
  score: number;
}

/**
 * Hybrid search: the closest passages by meaning (pgvector cosine) and by words (full text),
 * merged by reciprocal rank. Runs inside the caller's transaction, so Row-Level Security
 * limits it to the company, and for the advisor to shareable, indexed sources.
 */
export async function searchKnowledge(
  tx: TenantTx,
  embeddings: EmbeddingAdapter,
  query: string,
  options: { limit?: number; shareableOnly?: boolean } = {},
): Promise<KnowledgePassage[]> {
  const limit = Math.min(options.limit ?? 5, 10);
  const text = query.trim().slice(0, 500);
  if (!text) return [];
  const [vector] = await embeddings.embed([text], "query");
  const shareable = options.shareableOnly ?? true;
  type Row = {
    id: string;
    source_id: string;
    title: string;
    kind: string;
    page: number | null;
    content: string;
  };
  const byVector = await tx.$queryRaw<Row[]>`
    SELECT c.id, c.source_id, s.title, s.kind::text AS kind, c.page, c.content
      FROM knowledge_chunks c JOIN knowledge_sources s ON s.id = c.source_id
     WHERE s.status = 'INDEXED' AND (s.shareable OR NOT ${shareable})
       AND c.embedding IS NOT NULL AND c.embedding_model = ${embeddings.name}
     ORDER BY c.embedding OPERATOR(extensions.<=>) ${toVectorLiteral(vector!)}::extensions.vector
     LIMIT 20`;
  const byWords = await tx.$queryRaw<Row[]>`
    SELECT c.id, c.source_id, s.title, s.kind::text AS kind, c.page, c.content
      FROM knowledge_chunks c JOIN knowledge_sources s ON s.id = c.source_id
     WHERE s.status = 'INDEXED' AND (s.shareable OR NOT ${shareable})
       AND c.search_text @@ plainto_tsquery('simple', ${text})
     ORDER BY ts_rank(c.search_text, plainto_tsquery('simple', ${text})) DESC
     LIMIT 20`;
  const scores = new Map<string, { row: Row; score: number }>();
  const fuse = (rows: Row[]) =>
    rows.forEach((row, rank) => {
      const entry = scores.get(row.id) ?? { row, score: 0 };
      entry.score += 1 / (60 + rank);
      scores.set(row.id, entry);
    });
  fuse(byVector);
  fuse(byWords);
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ row, score }) => ({
      chunkId: row.id,
      sourceId: row.source_id,
      title: row.title,
      kind: row.kind,
      page: row.page,
      content: row.content,
      score: Math.round(score * 10_000) / 10_000,
    }));
}

/** The automatic knowledge text for a CRM project (no prices: those always come from tools). */
export async function projectKnowledgePages(
  tx: TenantTx,
  projectId: string,
): Promise<ExtractedPage[]> {
  const p = await tx.project.findUnique({
    where: { id: projectId },
    include: { towers: true },
  });
  if (!p) return [];
  const types = await tx.unit.groupBy({
    by: ["unitType"],
    where: { projectId, status: "AVAILABLE" },
    _count: true,
  });
  const lines = [
    `Project: ${p.name}`,
    p.developerName ? `Developer: ${p.developerName}` : null,
    `Location: ${[p.locality, p.city, p.state].filter(Boolean).join(", ")}`,
    p.address ? `Address: ${p.address}` : null,
    p.reraNumber ? `RERA registration: ${p.reraNumber}` : null,
    `Status: ${p.status.replace(/_/g, " ").toLowerCase()}`,
    p.possessionDate
      ? `Expected possession: ${formatCalendarDate(p.possessionDate.toISOString().slice(0, 10) as never, "en")}`
      : null,
    p.towers.length ? `Towers: ${p.towers.map((t) => t.name).join(", ")}` : null,
    p.amenities.length ? `Amenities: ${p.amenities.join(", ")}` : null,
    types.length ? `Homes available: ${types.map((t) => t.unitType).join(", ")}` : null,
  ].filter(Boolean);
  const pages: ExtractedPage[] = [{ page: null, text: lines.join("\n") }];
  for (const [locale, text] of Object.entries((p.description ?? {}) as Record<string, string>)) {
    if (typeof text === "string" && text.trim())
      pages.push({ page: null, text: `${p.name} (${locale}): ${text}` });
  }
  return pages;
}

/** Creates (or marks for refresh) the automatic knowledge source of a project. Idempotent. */
export async function refreshProjectKnowledge(tx: TenantTx, orgId: string, projectId: string) {
  const project = await tx.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  return tx.knowledgeSource.upsert({
    where: { projectId },
    create: {
      organizationId: orgId,
      kind: "PROJECT",
      title: project.name,
      projectId,
      status: "PENDING",
    },
    update: { title: project.name, status: "PENDING" },
  });
}

export interface IndexDeps {
  embeddings: EmbeddingAdapter;
  loadFile: (storageKey: string) => Promise<Uint8Array>;
}

export type IndexOutcome = "INDEXED" | "UNCHANGED" | "FAILED" | "MISSING";

/**
 * Indexes one source (system context, worker): text, chunks, vectors. Unchanged text with the
 * same embedding model is not embedded again. Running twice does no harm.
 */
export async function indexKnowledgeSource(
  tx: TenantTx,
  sourceId: string,
  deps: IndexDeps,
): Promise<IndexOutcome> {
  const source = await tx.knowledgeSource.findUnique({ where: { id: sourceId } });
  if (!source) return "MISSING";
  let pages: ExtractedPage[];
  try {
    if (source.kind === "FAQ") {
      pages = [{ page: null, text: `${source.question ?? source.title}\n${source.answer ?? ""}` }];
    } else if (source.kind === "PROJECT") {
      pages = source.projectId ? await projectKnowledgePages(tx, source.projectId) : [];
      if (!pages.length) throw new ExtractError("NO_TEXT", "project not found");
    } else {
      if (!source.storageKey || !source.contentType)
        throw new ExtractError("UNREADABLE", "no file");
      pages = await extractText(await deps.loadFile(source.storageKey), source.contentType);
    }
  } catch (error) {
    const code = error instanceof ExtractError ? error.code : "UNREADABLE";
    await tx.knowledgeSource.update({
      where: { id: sourceId },
      data: { status: "FAILED", error: code },
    });
    return "FAILED";
  }
  const hash = createHash("sha256")
    .update(deps.embeddings.name)
    .update(JSON.stringify(pages))
    .digest("hex");
  if (source.contentHash === hash && (await tx.knowledgeChunk.count({ where: { sourceId } })) > 0) {
    if (source.status !== "INDEXED") {
      await tx.knowledgeSource.update({
        where: { id: sourceId },
        data: { status: "INDEXED", error: null },
      });
    }
    return "UNCHANGED";
  }
  const chunks = chunkPages(pages);
  const vectors = await deps.embeddings.embed(
    chunks.map((c) => c.content),
    "document",
  );
  await tx.knowledgeChunk.deleteMany({ where: { sourceId } });
  for (const [i, c] of chunks.entries()) {
    await tx.$executeRaw`
      INSERT INTO knowledge_chunks (organization_id, source_id, locale, page, position, content, embedding, embedding_model)
      VALUES (${source.organizationId}::uuid, ${sourceId}::uuid, ${source.locale}, ${c.page}, ${c.position},
              ${c.content}, ${toVectorLiteral(vectors[i]!)}::extensions.vector, ${deps.embeddings.name})`;
  }
  await tx.knowledgeSource.update({
    where: { id: sourceId },
    data: { status: "INDEXED", error: null, contentHash: hash, indexedAt: new Date() },
  });
  return "INDEXED";
}
