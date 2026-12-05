/**
 * Text from knowledge files: PDF (page by page), DOCX and plain text. Scanned PDFs without a
 * text layer give no text: the source is marked FAILED with a clear reason (no OCR yet).
 */
export interface ExtractedPage {
  page: number | null;
  text: string;
}

export const KNOWLEDGE_FILE_TYPES = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
} as const;

export const MAX_KNOWLEDGE_FILE_BYTES = 10 * 1024 * 1024;

export class ExtractError extends Error {
  constructor(
    public readonly code: "UNSUPPORTED_TYPE" | "NO_TEXT" | "TOO_LARGE" | "UNREADABLE",
    message: string,
  ) {
    super(message);
    this.name = "ExtractError";
  }
}

export async function extractText(
  bytes: Uint8Array,
  contentType: string,
): Promise<ExtractedPage[]> {
  if (bytes.byteLength > MAX_KNOWLEDGE_FILE_BYTES)
    throw new ExtractError("TOO_LARGE", "file too large");
  const kind = KNOWLEDGE_FILE_TYPES[contentType as keyof typeof KNOWLEDGE_FILE_TYPES];
  let pages: ExtractedPage[];
  try {
    if (kind === "pdf") {
      const { extractText: pdfText } = await import("unpdf");
      const { text } = await pdfText(new Uint8Array(bytes), { mergePages: false });
      pages = text.map((t, i) => ({ page: i + 1, text: t }));
    } else if (kind === "docx") {
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      pages = [{ page: null, text: result.value }];
    } else if (kind === "txt") {
      pages = [{ page: null, text: new TextDecoder("utf-8", { fatal: false }).decode(bytes) }];
    } else {
      throw new ExtractError("UNSUPPORTED_TYPE", "only PDF, DOCX and TXT files");
    }
  } catch (error) {
    if (error instanceof ExtractError) throw error;
    throw new ExtractError("UNREADABLE", "the file could not be read");
  }
  pages = pages
    .map((p) => ({ ...p, text: p.text.replaceAll(String.fromCharCode(0), "").trim() }))
    .filter((p) => p.text);
  if (!pages.length) throw new ExtractError("NO_TEXT", "no text found (scanned file?)");
  return pages;
}
