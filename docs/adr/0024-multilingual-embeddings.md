# 0024. Multilingual embeddings (Voyage voyage-3.5) in pgvector

- **Status:** accepted
- **Date:** 2026-12-05

## Context

Customers ask in English, Hindi, Marathi, Tamil, Roman-script Hindi and Hinglish. Company FAQs
and brochures are often in English only. Search must find the right passage across languages.

## Decision

- Knowledge is cut into chunks (about 900 characters, with page numbers) and stored in
  `knowledge_chunks` with `organization_id`, RLS, language and a 1024-number vector (pgvector).
- Vectors come from **Voyage `voyage-3.5`**: one multilingual model that covers Indian
  languages and Roman-script Hindi, so a Hinglish question finds an English FAQ. It is called with
  plain `fetch` (no SDK) and is the embedding provider recommended alongside Anthropic models.
- Search is **hybrid**: vector similarity plus Postgres full-text search (any word matches),
  combined by reciprocal-rank fusion, always filtered by company and "shareable".
- A FAKE embedding model (character trigrams, deterministic) is used in tests, the seed and when
  `VOYAGE_API_KEY` is empty. Each chunk stores the model name, so changing model re-indexes.

## Consequences

- Names, numbers and RERA ids stay exact because the full-text half matches them literally.
- A second paid service (Voyage) is needed in production; without its key, search quality falls
  back to the trigram model plus full text.
