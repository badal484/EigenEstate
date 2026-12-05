import { existsSync } from "node:fs";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { pdfFromImages, textPdf } from "./pdf.ts";

/**
 * Synthetic SPECIMEN documents for tests, demos and the evaluation (fake names, fake numbers).
 * A "scan" is a drawn page image that also carries its text in a PNG tEXt chunk, so the FAKE
 * reader can read it without an OCR account; a real OCR reader reads the drawn text.
 */

function pngWithText(png: Buffer, pages: string[]): Buffer {
  // Insert a tEXt chunk after IHDR: keyword "eigen-fake-text", value base64(JSON pages).
  const ihdrEnd = 8 + 4 + 4 + 13 + 4;
  const data = Buffer.from(
    `eigen-fake-text\0${Buffer.from(JSON.stringify(pages)).toString("base64")}`,
    "latin1",
  );
  const type = Buffer.from("tEXt", "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
  return Buffer.concat([png.subarray(0, ihdrEnd), len, type, data, crc, png.subarray(ihdrEnd)]);
}

let fontsReady = false;
async function canvasLib() {
  const lib = await import("@napi-rs/canvas");
  if (!fontsReady) {
    fontsReady = true;
    // Devanagari for Hindi and Marathi specimens (system fonts; drawing only).
    for (const p of [
      "/System/Library/Fonts/Kohinoor.ttc",
      "/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc",
      "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
    ]) {
      if (existsSync(p)) lib.GlobalFonts.registerFromPath(p, "Devanagari");
    }
  }
  return lib;
}

/** A drawn page with the SPECIMEN watermark. */
export async function drawPage(
  lines: string[],
  options: { width?: number; height?: number; qr?: Buffer } = {},
): Promise<Buffer> {
  const { createCanvas, loadImage } = await canvasLib();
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
  const pdf = await pdfFromImages(images);
  const { PDFDocument, PDFName, PDFString } = await import("pdf-lib");
  const doc = await PDFDocument.load(pdf);
  // A literal (not hex) string, so the marker stays readable in the file bytes.
  const payload = Buffer.from(JSON.stringify(pages.map((p) => p.join("\n")))).toString("base64");
  (doc as unknown as { getInfoDict(): { set(k: unknown, v: unknown): void } })
    .getInfoDict()
    .set(PDFName.of("EigenFakeText"), PDFString.of(`eigen-fake-text:${payload}`));
  return Buffer.from(await doc.save({ useObjectStreams: false }));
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
