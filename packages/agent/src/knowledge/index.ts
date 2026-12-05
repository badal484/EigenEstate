import { createHash } from "node:crypto";
import { type Db, emitEvent, type TenantTx } from "@eigen/db";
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
  // Any of the words (customers ask whole questions; requiring all of them rarely matches),
  // ranked by how many and how often they match.
  const byWords = await tx.$queryRaw<Row[]>`
    WITH q AS (
      SELECT nullif(replace(plainto_tsquery('simple', ${text})::text, '&', '|'), '')::tsquery AS query
    )
    SELECT c.id, c.source_id, s.title, s.kind::text AS kind, c.page, c.content
      FROM q, knowledge_chunks c JOIN knowledge_sources s ON s.id = c.source_id
     WHERE q.query IS NOT NULL AND s.status = 'INDEXED' AND (s.shareable OR NOT ${shareable})
       AND c.search_text @@ q.query
     ORDER BY ts_rank(c.search_text, q.query) DESC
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
 * Indexes one source: text, chunks, vectors. Reading and writing are two short transactions;
 * the embedding call happens between them, outside any transaction. Unchanged text with the
 * same embedding model is not embedded again. A source edited meanwhile is left PENDING for
 * the next pass. Running twice does no harm.
 */
export async function indexKnowledgeSource(
  db: Db,
  orgId: string,
  sourceId: string,
  deps: IndexDeps,
): Promise<IndexOutcome> {
  const read = await db.withOrg(orgId, async (tx) => {
    const source = await tx.knowledgeSource.findUnique({ where: { id: sourceId } });
    if (!source) return null;
    const chunks = await tx.knowledgeChunk.count({ where: { sourceId } });
    const pages =
      source.kind === "FAQ"
        ? [{ page: null, text: `${source.question ?? source.title}\n${source.answer ?? ""}` }]
        : source.kind === "PROJECT" && source.projectId
          ? await projectKnowledgePages(tx, source.projectId)
          : null;
    return { source, chunks, pages };
  });
  if (!read) return "MISSING";
  const { source } = read;
  const fail = async (error: unknown) => {
    const code = error instanceof ExtractError ? error.code : "UNREADABLE";
    await db.withOrg(orgId, (tx) =>
      tx.knowledgeSource.updateMany({
        where: { id: sourceId, updatedAt: source.updatedAt },
        data: { status: "FAILED", error: code },
      }),
    );
    return "FAILED" as const;
  };
  let pages: ExtractedPage[];
  try {
    if (read.pages) {
      pages = read.pages;
    } else {
      if (!source.storageKey || !source.contentType)
        throw new ExtractError("UNREADABLE", "no file");
      pages = await extractText(await deps.loadFile(source.storageKey), source.contentType);
    }
    if (!pages.length) throw new ExtractError("NO_TEXT", "nothing to index");
  } catch (error) {
    return fail(error);
  }
  const hash = createHash("sha256")
    .update(deps.embeddings.name)
    .update(JSON.stringify(pages))
    .digest("hex");
  if (source.contentHash === hash && read.chunks > 0) {
    if (source.status !== "INDEXED") {
      await db.withOrg(orgId, (tx) =>
        tx.knowledgeSource.updateMany({
          where: { id: sourceId, updatedAt: source.updatedAt },
          data: { status: "INDEXED", error: null },
        }),
      );
    }
    return "UNCHANGED";
  }
  const chunks = chunkPages(pages);
  let vectors: number[][];
  try {
    vectors = await deps.embeddings.embed(
      chunks.map((c) => c.content),
      "document",
    );
  } catch {
    // The provider is down: stay PENDING and try again on the next pass.
    return "FAILED";
  }
  return db.withOrg(orgId, async (tx) => {
    const current = await tx.knowledgeSource.findUnique({ where: { id: sourceId } });
    if (!current || current.updatedAt.getTime() !== source.updatedAt.getTime()) return "MISSING";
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
    await emitEvent(tx, {
      type: "knowledge.source_indexed",
      organizationId: orgId,
      payload: { sourceId, status: "INDEXED" },
      actor: { type: "SYSTEM", label: "knowledge indexer" },
    });
    return "INDEXED" as const;
  });
}

/** Sources waiting to be indexed, across companies (narrow SECURITY DEFINER function). */
export async function pendingKnowledge(db: Db, limit = 5) {
  return db.prisma.$queryRaw<Array<{ organization_id: string; source_id: string }>>`
    SELECT organization_id, source_id FROM advisor_pending_knowledge(${limit}::int)`;
}
