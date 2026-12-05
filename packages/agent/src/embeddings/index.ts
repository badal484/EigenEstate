import { createHash } from "node:crypto";

/**
 * Turns text into vectors for knowledge search (ADR 0024). Every vector has 1024 numbers,
 * matching the knowledge_chunks.embedding column.
 */
export const EMBEDDING_DIMENSIONS = 1024;

export interface EmbeddingAdapter {
  /** Stored with each chunk so a model change re-indexes cleanly. */
  readonly name: string;
  embed(texts: string[], kind: "document" | "query"): Promise<number[][]>;
}

export class EmbeddingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingError";
  }
}

/**
 * Voyage multilingual embeddings (voyage-3.5): one model for English, Hindi, Marathi, Tamil
 * and the other Indian languages, including Roman-script Hindi, so a question in Hinglish
 * finds an FAQ written in English. Called with plain fetch (no extra SDK).
 */
export function createVoyageEmbeddings(options: {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
}): EmbeddingAdapter {
  const model = options.model ?? "voyage-3.5";
  return {
    name: `voyage:${model}`,
    async embed(texts, kind) {
      if (!texts.length) return [];
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 64) {
        const batch = texts.slice(i, i + 64);
        const res = await fetch("https://api.voyageai.com/v1/embeddings", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            input: batch,
            model,
            input_type: kind,
            output_dimension: EMBEDDING_DIMENSIONS,
          }),
          signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
        });
        if (!res.ok) throw new EmbeddingError(`embedding request failed (${res.status})`);
        const body = (await res.json()) as { data: Array<{ embedding: number[]; index: number }> };
        for (const d of [...body.data].sort((a, b) => a.index - b.index)) out.push(d.embedding);
      }
      return out;
    },
  };
}

/**
 * FAKE embeddings for tests, CI and local use without a key: hashed character trigrams and
 * words into 1024 buckets, normalised. Deterministic; similar spellings land close together,
 * which is enough to test search and ranking (not meaning across languages).
 */
export function createFakeEmbeddings(): EmbeddingAdapter {
  return {
    name: "fake:trigram-1024",
    async embed(texts) {
      return texts.map(fakeVector);
    },
  };
}

export function fakeVector(text: string): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const clean = ` ${text.toLowerCase().normalize("NFC").replace(/\s+/g, " ").trim()} `;
  const add = (token: string, weight: number) => {
    const h = createHash("sha1").update(token).digest();
    const bucket = h.readUInt16BE(0) % EMBEDDING_DIMENSIONS;
    v[bucket]! += h[2]! % 2 === 0 ? weight : -weight;
  };
  const chars = [...clean];
  for (let i = 0; i + 3 <= chars.length; i++) add(chars.slice(i, i + 3).join(""), 1);
  for (const word of clean.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1))
    add(`w:${word}`, 2);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

/** pgvector text form: [0.1,0.2,...]. */
export const toVectorLiteral = (v: number[]) => `[${v.map((x) => x.toFixed(6)).join(",")}]`;
