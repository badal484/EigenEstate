import { existsSync } from "node:fs";
import heicConvert from "heic-convert";
import jsQRModule from "jsqr";
import sharp from "sharp";

/**
 * Image handling for scans and photos (Prompt 8): HEIC to PNG, EXIF rotation fixed, multi-page
 * TIFF split, a simple quality score (blur and darkness) to ask for a better copy, black boxes
 * over masked areas, and QR code detection (Aadhaar QR codes are blacked out).
 */

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PageImage {
  png: Buffer;
  width: number;
  height: number;
}

export interface ImageQuality {
  /** Variance of the Laplacian on a small grey copy: low means blurry. */
  sharpness: number;
  /** Mean brightness 0-255: low means too dark. */
  brightness: number;
  blurry: boolean;
  dark: boolean;
  /** 0-100 for people and the reader choice. */
  score: number;
}

export const BLUR_THRESHOLD = 60;
export const DARK_THRESHOLD = 55;

/** Pages of an image file as PNGs, upright (EXIF rotation applied). */
export async function imagePages(bytes: Uint8Array, contentType: string): Promise<PageImage[]> {
  let input = Buffer.from(bytes);
  if (contentType === "image/heic") {
    input = Buffer.from(await heicConvert({ buffer: input, format: "PNG" }));
  }
  const meta = await sharp(input).metadata();
  const pages = contentType === "image/tiff" ? (meta.pages ?? 1) : 1;
  const out: PageImage[] = [];
  for (let page = 0; page < pages; page++) {
    const { data, info } = await sharp(input, { page })
      .rotate()
      .png()
      .toBuffer({ resolveWithObject: true });
    out.push({ png: data, width: info.width, height: info.height });
  }
  return out;
}

export async function imageQuality(png: Buffer): Promise<ImageQuality> {
  const { data, info } = await sharp(png)
    .greyscale()
    .resize({ width: 512, withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i]!;
  const brightness = data.length ? sum / data.length : 0;
  // Laplacian (4-neighbour) variance.
  let n = 0;
  let mean = 0;
  let m2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * data[i]! - data[i - 1]! - data[i + 1]! - data[i - w]! - data[i + w]!;
      n++;
      const d = lap - mean;
      mean += d / n;
      m2 += d * (lap - mean);
    }
  }
  const sharpness = n > 1 ? m2 / (n - 1) : 0;
  const blurry = sharpness < BLUR_THRESHOLD;
  const dark = brightness < DARK_THRESHOLD;
  const score = Math.max(
    0,
    Math.min(100, Math.round(Math.min(sharpness / 3, 70) + Math.min(brightness / 255, 1) * 30)),
  );
  return { sharpness, brightness, blurry, dark, score };
}

/** Draws black rectangles (boxes scaled 0..1) over a page image. */
export async function blackout(png: Buffer, boxes: Box[]): Promise<Buffer> {
  if (!boxes.length) return png;
  const meta = await sharp(png).metadata();
  const W = meta.width ?? 1;
  const H = meta.height ?? 1;
  const overlays = boxes.map((b) => {
    const left = Math.max(0, Math.floor(Math.min(b.x1, b.x2) * W) - 2);
    const top = Math.max(0, Math.floor(Math.min(b.y1, b.y2) * H) - 2);
    const width = Math.max(1, Math.min(W - left, Math.ceil(Math.abs(b.x2 - b.x1) * W) + 4));
    const height = Math.max(1, Math.min(H - top, Math.ceil(Math.abs(b.y2 - b.y1) * H) + 4));
    return {
      input: { create: { width, height, channels: 3 as const, background: "#000000" } },
      left,
      top,
    };
  });
  return sharp(png).composite(overlays).png().toBuffer();
}

/** QR codes on a page (box scaled 0..1 and whether it looks like an Aadhaar secure QR). */
export async function findQrCodes(png: Buffer): Promise<Array<{ box: Box; aadhaarLike: boolean }>> {
  const { data, info } = await sharp(png)
    .resize({ width: 1600, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const found: Array<{ box: Box; aadhaarLike: boolean }> = [];
  const jsQR = ((jsQRModule as unknown as { default?: typeof jsQRModule }).default ??
    jsQRModule) as unknown as (
    data: Uint8ClampedArray,
    width: number,
    height: number,
  ) => {
    data: string;
    location: Record<
      "topLeftCorner" | "topRightCorner" | "bottomLeftCorner" | "bottomRightCorner",
      { x: number; y: number }
    >;
  } | null;
  const code = jsQR(
    new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    info.width,
    info.height,
  );
  if (code) {
    const xs = [
      code.location.topLeftCorner.x,
      code.location.topRightCorner.x,
      code.location.bottomLeftCorner.x,
      code.location.bottomRightCorner.x,
    ];
    const ys = [
      code.location.topLeftCorner.y,
      code.location.topRightCorner.y,
      code.location.bottomLeftCorner.y,
      code.location.bottomRightCorner.y,
    ];
    const pad = 0.02;
    found.push({
      box: {
        x1: Math.max(0, Math.min(...xs) / info.width - pad),
        y1: Math.max(0, Math.min(...ys) / info.height - pad),
        x2: Math.min(1, Math.max(...xs) / info.width + pad),
        y2: Math.min(1, Math.max(...ys) / info.height + pad),
      },
      // The Aadhaar secure QR holds a long run of digits; older ones hold XML with "uid".
      aadhaarLike:
        /^\d{200,}$/.test(code.data) ||
        /uid="?\d{4}/i.test(code.data) ||
        /aadhaar/i.test(code.data),
    });
  }
  return found;
}

/** The PNG pixels only, re-encoded (no metadata or extra chunks of the original file). */
export async function cleanPng(png: Buffer): Promise<Buffer> {
  return sharp(png).png().toBuffer();
}

let fontsReady = false;
/** @napi-rs/canvas with Devanagari fonts registered (system fonts, when present). */
export async function canvasWithFonts() {
  const lib = await import("@napi-rs/canvas");
  if (!fontsReady) {
    fontsReady = true;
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

/** A plain page image of (masked) text: the page view of a Word file. */
export async function textPageImage(text: string): Promise<Buffer> {
  const { createCanvas } = await canvasWithFonts();
  const W = 1240;
  const lines = text.split("\n").flatMap((l) => {
    const out: string[] = [];
    for (let i = 0; i < Math.max(1, l.length); i += 90) out.push(l.slice(i, i + 90));
    return out;
  });
  const H = Math.max(1754, 120 + lines.length * 40);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#111111";
  ctx.font = "24px Devanagari, sans-serif";
  lines.forEach((line, i) => ctx.fillText(line, 80, 100 + i * 40));
  return canvas.toBuffer("image/png");
}
