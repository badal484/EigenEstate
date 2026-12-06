/**
 * Help centre search: words (any language) plus vectors, fused like the knowledge base, over
 * PLATFORM articles only (never company data). Articles a plan or feature does not include are
 * left out. Each article is shown in the person's language, else English.
 */
import type { TenantTx } from "@eigen/db";
import { type EmbeddingAdapter, toVectorLiteral } from "../embeddings/index.ts";

export interface HelpHit {
  id: string;
  slug: string;
  category: string;
  title: string;
  excerpt: string;
  locale: string;
}

type Row = { article_id: string };

export async function searchHelpArticles(
  tx: TenantTx,
  embeddings: EmbeddingAdapter | null,
  input: {
    q?: string;
    screen?: string;
    locale: string;
    planCode?: string | null;
    features?: string[];
    limit?: number;
  },
): Promise<HelpHit[]> {
  const limit = Math.min(input.limit ?? 6, 20);
  const text = (input.q ?? "").trim().slice(0, 300);
  const scores = new Map<string, number>();
  const fuse = (rows: Row[]) =>
    rows.forEach((r, rank) =>
      scores.set(r.article_id, (scores.get(r.article_id) ?? 0) + 1 / (60 + rank)),
    );
  if (text) {
    fuse(
      await tx.$queryRaw<Row[]>`
      WITH q AS (SELECT nullif(replace(plainto_tsquery('simple', ${text})::text, '&', '|'), '')::tsquery AS query)
      SELECT t.article_id FROM q, help_article_translations t
       WHERE q.query IS NOT NULL AND t.search @@ q.query
       ORDER BY ts_rank(t.search, q.query) DESC LIMIT 30`,
    );
    if (embeddings) {
      const [vector] = await embeddings.embed([text], "query");
      fuse(
        await tx.$queryRaw<Row[]>`
        SELECT t.article_id FROM help_article_translations t
         WHERE t.embedding IS NOT NULL AND t.embedding_model = ${embeddings.name}
         ORDER BY t.embedding OPERATOR(extensions.<=>) ${toVectorLiteral(vector!)}::extensions.vector LIMIT 30`,
      );
    }
  }
  // Published only (the database's policy), and only what this plan includes.
  const articles = await tx.helpArticle.findMany({
    where: {
      status: "PUBLISHED",
      ...(text ? { id: { in: [...scores.keys()] } } : {}),
      ...(input.screen ? { screens: { has: input.screen } } : {}),
    },
  });
  const visible = articles.filter(
    (a) =>
      (a.plans.length === 0 || (input.planCode && a.plans.includes(input.planCode))) &&
      (a.features.length === 0 || a.features.every((f) => input.features?.includes(f))),
  );
  const ordered = text
    ? visible.sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))
    : visible.sort((a, b) => a.slug.localeCompare(b.slug));
  const top = ordered.slice(0, limit);
  const translations = await tx.helpArticleTranslation.findMany({
    where: { articleId: { in: top.map((a) => a.id) }, locale: { in: [input.locale, "en"] } },
  });
  return top.map((a) => {
    const t =
      translations.find((x) => x.articleId === a.id && x.locale === input.locale) ??
      translations.find((x) => x.articleId === a.id && x.locale === "en");
    const plain = (t?.bodyMd ?? "")
      .replace(/[#*_`>[\]()!-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return {
      id: a.id,
      slug: a.slug,
      category: a.category,
      title: t?.title ?? a.slug,
      excerpt: plain.slice(0, 220),
      locale: t?.locale ?? "en",
    };
  });
}

/** Stores vectors for an article's translations (staff save, seed). */
export async function indexHelpArticle(
  tx: TenantTx,
  embeddings: EmbeddingAdapter,
  articleId: string,
): Promise<number> {
  const rows = await tx.helpArticleTranslation.findMany({ where: { articleId } });
  if (!rows.length) return 0;
  const vectors = await embeddings.embed(
    rows.map((r) => `${r.title}\n${r.bodyMd}`.slice(0, 8000)),
    "document",
  );
  for (const [i, r] of rows.entries()) {
    await tx.$executeRaw`UPDATE help_article_translations
      SET embedding = ${toVectorLiteral(vectors[i]!)}::extensions.vector, embedding_model = ${embeddings.name}
      WHERE id = ${r.id}::uuid`;
  }
  return rows.length;
}
