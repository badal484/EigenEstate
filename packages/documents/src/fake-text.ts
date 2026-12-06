import { crc32 } from "node:zlib";

/**
 * Test-file text for the FAKE readers (no OCR account in tests): a PNG carries its pages in a
 * tEXt chunk "eigen-fake-text", a PDF in its info dictionary. Real files never have it. When the
 * pipeline sends a masked page out, it carries the MASKED text the same way, so the FAKE reader
 * reads exactly what a real one would see.
 */

const MARKER = "eigen-fake-text";

/** Text embedded in test files (JSON array of page texts), or null. */
export function embeddedFakeText(bytes: Uint8Array): string[] | null {
  const buf = Buffer.from(bytes);
  const at = buf.indexOf(MARKER);
  if (at < 0) return null;
  // PNG tEXt: keyword\0text ; PDF: eigen-fake-text:<base64>
  const rest = buf.subarray(at + MARKER.length, at + MARKER.length + 400_000).toString("latin1");
  const m = /^[\0:]([A-Za-z0-9+/=]+)/.exec(rest);
  if (!m) return null;
  try {
    const pages = JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8")) as unknown;
    return Array.isArray(pages) ? pages.map(String) : null;
  } catch {
    return null;
  }
}

/** A PNG with the page texts in a tEXt chunk after IHDR. */
export function pngWithText(png: Buffer, pages: string[]): Buffer {
  const ihdrEnd = 8 + 4 + 4 + 13 + 4;
  const data = Buffer.from(
    `${MARKER}\0${Buffer.from(JSON.stringify(pages)).toString("base64")}`,
    "latin1",
  );
  const type = Buffer.from("tEXt", "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
  return Buffer.concat([png.subarray(0, ihdrEnd), len, type, data, crc, png.subarray(ihdrEnd)]);
}

/** A PDF with the page texts in its info dictionary (a literal string, readable in the bytes). */
export async function pdfWithText(pdf: Uint8Array, pages: string[]): Promise<Buffer> {
  const { PDFDocument, PDFName, PDFString } = await import("pdf-lib");
  const doc = await PDFDocument.load(pdf);
  const payload = Buffer.from(JSON.stringify(pages)).toString("base64");
  (doc as unknown as { getInfoDict(): { set(k: unknown, v: unknown): void } })
    .getInfoDict()
    .set(PDFName.of("EigenFakeText"), PDFString.of(`${MARKER}:${payload}`));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
