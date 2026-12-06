import sharp from "sharp";
import { pdfWithText, pngWithText } from "./fake-text.ts";
import { canvasWithFonts } from "./image.ts";
import { pdfFromImages, textPdf } from "./pdf.ts";

/**
 * Synthetic SPECIMEN documents for tests, demos and the evaluation (fake names, fake numbers).
 * A "scan" is a drawn page image that also carries its text in a PNG tEXt chunk, so the FAKE
 * reader can read it without an OCR account; a real OCR reader reads the drawn text.
 */

/** A drawn page with the SPECIMEN watermark. */
export async function drawPage(
  lines: string[],
  options: { width?: number; height?: number; qr?: Buffer } = {},
): Promise<Buffer> {
  const { createCanvas, loadImage } = await canvasWithFonts();
  const W = options.width ?? 1240;
  const H = options.height ?? 1754;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 6);
  ctx.fillStyle = "rgba(200, 0, 0, 0.12)";
  ctx.font = "bold 180px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("SPECIMEN", 0, 0);
  ctx.restore();
  ctx.fillStyle = "#111111";
  ctx.font = "34px Devanagari, sans-serif";
  let y = 120;
  for (const line of lines) {
    ctx.fillText(line, 90, y);
    y += 56;
  }
  if (options.qr) {
    const img = await loadImage(options.qr);
    ctx.drawImage(img, W - 420, 140, 330, 330);
  }
  return canvas.toBuffer("image/png");
}

/** A scanned page image carrying its text for the FAKE reader. */
export async function scanPng(
  pages: string[][],
  options: { blur?: number; dark?: boolean; qr?: Buffer } = {},
): Promise<Buffer> {
  let png = await drawPage(pages[0]!, { qr: options.qr });
  if (options.blur) png = await sharp(png).blur(options.blur).png().toBuffer();
  if (options.dark) png = await sharp(png).linear(0.15, 0).png().toBuffer();
  return pngWithText(
    png,
    pages.map((p) => p.join("\n")),
  );
}

/** A scanned PDF (page images, no text layer); the text rides in the PDF keywords for FAKE. */
export async function scanPdf(pages: string[][]): Promise<Buffer> {
  const images: Buffer[] = [];
  for (const p of pages) images.push(await drawPage(p));
  return pdfWithText(
    await pdfFromImages(images),
    pages.map((p) => p.join("\n")),
  );
}

/** A digital PDF with a real text layer (Latin script; pdf-lib's standard font). */
export async function digitalPdf(pages: string[][]): Promise<Buffer> {
  return textPdf(
    pages.map((p) => ["SPECIMEN - not a real document", ...p]),
    { title: "SPECIMEN" },
  );
}

/** A QR code image (for the Aadhaar specimen). */
export async function qrPng(data: string): Promise<Buffer> {
  const QR = await import("qrcode");
  return QR.toBuffer(data, { type: "png", width: 330, margin: 1 });
}
