/**
 * Installs the starter help articles (English and Hindi) and indexes them for search.
 * Platform content, needed in every environment: run once after migrating (`pnpm help:install`).
 * Create-only: an article that already exists (staff may have edited it) is left alone; its
 * search index is refreshed. Runs as the migration owner (help articles are staff-written).
 */
import { createDb, type TenantTx } from "@eigen/db";
import { parseEnv, postgresUrl } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { z } from "zod";
import { createFakeEmbeddings, createVoyageEmbeddings } from "../src/embeddings/index.ts";
import { indexHelpArticle } from "../src/support/help.ts";
import { STARTER_ARTICLES } from "../src/support/starter-articles.ts";

loadDotEnv();
const env = loadConfigOrExit(() =>
  parseEnv(
    z.object({ MIGRATION_DATABASE_URL: postgresUrl, VOYAGE_API_KEY: z.string().optional() }),
  ),
);
const embeddings = env.VOYAGE_API_KEY
  ? createVoyageEmbeddings({ apiKey: env.VOYAGE_API_KEY })
  : createFakeEmbeddings();
const db = createDb({ url: env.MIGRATION_DATABASE_URL });
const tx = db.prisma as unknown as TenantTx;
let created = 0;
let indexed = 0;
try {
  for (const a of STARTER_ARTICLES) {
    let row = await tx.helpArticle.findUnique({ where: { slug: a.slug } });
    if (!row) {
      row = await tx.helpArticle.create({
        data: {
          slug: a.slug,
          category: a.category,
          tags: a.tags,
          features: a.features,
          screens: a.screens,
          status: "PUBLISHED",
          lastReviewedOn: new Date(Date.UTC(2026, 11, 6)),
        },
      });
      for (const [locale, t] of [
        ["en", a.en],
        ["hi", a.hi],
      ] as const) {
        await tx.helpArticleTranslation.create({
          data: { articleId: row.id, locale, title: t.title, bodyMd: t.body },
        });
      }
      created++;
    }
    indexed += await indexHelpArticle(tx, embeddings, row.id);
  }
  console.log(`help articles: ${created} created, ${indexed} translations indexed`);
} finally {
  await db.disconnect();
}
