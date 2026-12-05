import type { ExtractedPage } from "./extract.ts";

export interface Chunk {
  page: number | null;
  position: number;
  content: string;
}

/**
 * Splits text into passages of about `size` characters at paragraph or sentence boundaries,
 * with a small overlap so an answer split across a boundary is still found. Page numbers are
 * kept so answers can cite "brochure, page 3".
 */
export function chunkPages(pages: ExtractedPage[], size = 900, overlap = 120): Chunk[] {
  const chunks: Chunk[] = [];
  for (const p of pages) {
    const pieces = p.text
      .split(/\n\s*\n|(?<=[.!?।])\s+/u)
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    let current = "";
    const flush = () => {
      if (current.trim())
        chunks.push({ page: p.page, position: chunks.length, content: current.trim() });
    };
    for (const piece of pieces) {
      if (current && current.length + piece.length + 1 > size) {
        flush();
        current = current.slice(-overlap).replace(/^\S*\s/, "");
      }
      // A single very long piece is cut hard.
      let rest = piece;
      while (rest.length > size) {
        current = `${current} ${rest.slice(0, size)}`.trim();
        flush();
        current = "";
        rest = rest.slice(size - overlap);
      }
      current = `${current} ${rest}`.trim();
    }
    flush();
  }
  return chunks;
}
