import { PDFDocument } from "pdf-lib";

/**
 * PDF handling (Prompt 8): password-protected files (the password is used once, in memory,
 * and never stored), the text layer of digital PDFs, page images (for masking and scanned
 * pages) and rebuilding a masked PDF from page images.
 */

export class PdfPasswordNeeded extends Error {
  constructor(readonly wrongPassword: boolean) {
    super(wrongPassword ? "wrong PDF password" : "PDF needs a password");
    this.name = "PdfPasswordNeeded";
  }
}

async function openPdf(bytes: Uint8Array, password?: string) {
  const { getDocumentProxy } = await import("unpdf");
  try {
    return await getDocumentProxy(new Uint8Array(bytes), password ? { password } : {});
  } catch (error) {
    const name = (error as { name?: string }).name ?? "";
    const code = (error as { code?: number }).code;
    if (name === "PasswordException") throw new PdfPasswordNeeded(code === 2);
    throw error;
  }
}

export interface PdfTextPage {
  pageNumber: number;
  text: string;
  /** Text items with boxes scaled 0..1 (for masking a digital page). */
  items: Array<{ text: string; box: { x1: number; y1: number; x2: number; y2: number } }>;
}

/** The text layer, page by page (empty text on scanned pages). */
export async function pdfTextPages(bytes: Uint8Array, password?: string): Promise<PdfTextPage[]> {
  const pdf = await openPdf(bytes, password);
  const out: PdfTextPage[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: PdfTextPage["items"] = [];
    let text = "";
    let lastY: number | null = null;
    for (const raw of content.items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
      hasEOL?: boolean;
    }>) {
      if (typeof raw.str !== "string") continue;
      const [, , , , x = 0, y = 0] = raw.transform ?? [];
      if (lastY !== null && Math.abs(y - lastY) > 2 && !text.endsWith("\n")) text += "\n";
      text += raw.str;
      if (raw.hasEOL) text += "\n";
      lastY = y;
      if (raw.str.trim()) {
        const h = raw.height || 10;
        items.push({
          text: raw.str,
          box: {
            x1: x / view.width,
            y1: 1 - (y + h) / view.height,
            x2: (x + (raw.width ?? 0)) / view.width,
            y2: 1 - y / view.height,
          },
        });
      }
    }
    out.push({ pageNumber: p, text: text.replaceAll(String.fromCharCode(0), "").trim(), items });
  }
  return out;
}

/** Number of pages (also proves the password works). */
export async function pdfPageCount(bytes: Uint8Array, password?: string): Promise<number> {
  return (await openPdf(bytes, password)).numPages;
}

/** Renders pages to PNG (needs @napi-rs/canvas). */
export async function renderPdfPages(
  bytes: Uint8Array,
  password: string | undefined,
  pages: number[],
  scale = 2,
): Promise<Buffer[]> {
  const { renderPageAsImage } = await import("unpdf");
  const pdf = await openPdf(bytes, password);
  const out: Buffer[] = [];
  for (const p of pages) {
    const img = await renderPageAsImage(pdf, p, {
      canvasImport: () => import("@napi-rs/canvas"),
      scale,
    });
    out.push(Buffer.from(img as unknown as ArrayBuffer));
  }
  return out;
}

/** A PDF made of page images (the masked copy of a document). */
export async function pdfFromImages(pngs: Buffer[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (const png of pngs) {
    const img = await doc.embedPng(png);
    const page = doc.addPage([img.width / 2, img.height / 2]);
    page.drawImage(img, { x: 0, y: 0, width: img.width / 2, height: img.height / 2 });
  }
  return Buffer.from(await doc.save());
}

/** A simple text PDF (fixtures and the evidence pack cover). */
export async function textPdf(
  pages: string[][],
  options: { title?: string } = {},
): Promise<Buffer> {
  const { StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  if (options.title) doc.setTitle(options.title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([595, 842]);
    let y = 800;
    for (const line of lines) {
      page.drawText(line, { x: 48, y, size: 11, font });
      y -= 18;
    }
  }
  return Buffer.from(await doc.save());
}
