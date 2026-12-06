import { spawn, spawnSync } from "node:child_process";
import { findAadhaar, maskAadhaar, standardDigits, verhoeffValid } from "@eigen/shared";
import { type Box, findQrCodes } from "./image.ts";

/**
 * The local first pass (Prompt 8 follow-up, ADR 0050): before ANY outside reader (Sarvam) sees
 * a scanned page, our own server reads it with a self-hosted OCR engine (Tesseract, English +
 * Hindi) ONLY to find Aadhaar numbers (12 digits, Verhoeff check, a keyword nearby) and Aadhaar
 * QR codes, and blacks them out. The outside reader receives only the masked image.
 *
 * A page that looks like an identity card (the Aadhaar layout, an Aadhaar QR code, or a number
 * the local pass is not sure about) is NOT sent out at all: it is read here, by this engine.
 * The text the outside reader returns is masked again afterwards (second safety net).
 *
 * FAKE (tests and development) reads the text embedded in the synthetic test files and places
 * words where the fixtures draw them; it never runs in production (configuration refuses it).
 */

export interface OcrWord {
  text: string;
  box: Box;
  /** 0-100 (Tesseract confidence). */
  conf: number;
}

export interface OcrLine {
  words: OcrWord[];
}

export interface LocalOcr {
  readonly engine: "TESSERACT" | "FAKE";
  read(png: Buffer, hint?: { fakeText?: string }): Promise<OcrLine[]>;
}

export class LocalOcrUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalOcrUnavailable";
  }
}

// ------------------------------------------------------------------ TESSERACT

/** Tesseract languages installed (e.g. ["eng", "hin"]); empty when it is not installed. */
export function tesseractLanguages(bin = "tesseract"): string[] {
  try {
    const out = spawnSync(bin, ["--list-langs"], { encoding: "utf8", timeout: 10_000 });
    if (out.status !== 0) return [];
    return `${out.stdout}\n${out.stderr}`
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[a-z_]{3,}$/.test(l));
  } catch {
    return [];
  }
}

/** Parses Tesseract's TSV output into lines of words with boxes scaled 0..1. */
export function parseTesseractTsv(tsv: string): OcrLine[] {
  const rows = tsv.split("\n").slice(1);
  let width = 1;
  let height = 1;
  const lines = new Map<string, OcrWord[]>();
  for (const row of rows) {
    const c = row.split("\t");
    if (c.length < 12) continue;
    const [level, , block, par, line, , left, top, w, h, conf] = c.map(Number) as number[];
    const text = c.slice(11).join("\t").trim();
    if (level === 1) {
      width = w || 1;
      height = h || 1;
      continue;
    }
    if (level !== 5 || !text) continue;
    const key = `${block}.${par}.${line}`;
    const words = lines.get(key) ?? [];
    words.push({
      text,
      conf: conf ?? 0,
      box: {
        x1: left! / width,
        y1: top! / height,
        x2: (left! + w!) / width,
        y2: (top! + h!) / height,
      },
    });
    lines.set(key, words);
  }
  return [...lines.values()].map((words) => ({ words }));
}

export function tesseractOcr(options: { bin?: string; timeoutMs?: number } = {}): LocalOcr {
  const bin = options.bin ?? "tesseract";
  let langs: string | null = null;
  return {
    engine: "TESSERACT",
    async read(png) {
      if (langs === null) {
        const installed = tesseractLanguages(bin);
        if (!installed.includes("eng")) throw new LocalOcrUnavailable("tesseract not installed");
        langs = installed.includes("hin") ? "eng+hin" : "eng";
      }
      const tsv = await new Promise<string>((resolve, reject) => {
        const child = spawn(bin, ["stdin", "stdout", "-l", langs!, "--psm", "3", "tsv"], {
          stdio: ["pipe", "pipe", "pipe"],
        });
        const out: Buffer[] = [];
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new LocalOcrUnavailable("tesseract timed out"));
        }, options.timeoutMs ?? 120_000);
        child.stdout.on("data", (d: Buffer) => out.push(d));
        child.on("error", (e) => {
          clearTimeout(timer);
          reject(new LocalOcrUnavailable(e.message));
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
          else reject(new LocalOcrUnavailable(`tesseract exited ${code}`));
        });
        child.stdin.end(png);
      });
      return parseTesseractTsv(tsv);
    },
  };
}

// ------------------------------------------------------------------ FAKE

export interface FakeLocalOcr extends LocalOcr {
  calls: number;
}

/** Reads the embedded test text; words placed where fixtures.drawPage draws them. */
export function fakeLocalOcr(): FakeLocalOcr {
  // drawPage: 1240 x 1754, first baseline at 120, 56 apart, text from x=90, ~16.6 px a character.
  const W = 1240;
  const H = 1754;
  const r: FakeLocalOcr = {
    engine: "FAKE",
    calls: 0,
    async read(_png, hint) {
      r.calls++;
      const text = hint?.fakeText ?? "";
      return text.split("\n").map((line, n) => {
        const baseline = 120 + 56 * n;
        const words: OcrWord[] = [];
        let at = 0;
        for (const part of line.split(" ")) {
          if (part) {
            words.push({
              text: part,
              conf: 95,
              box: {
                x1: (90 + at * 16.6) / W,
                y1: (baseline - 32) / H,
                x2: Math.min(1, (90 + (at + [...part].length) * 16.6) / W),
                y2: (baseline + 10) / H,
              },
            });
          }
          at += [...part].length + 1;
        }
        return { words };
      });
    },
  };
  return r;
}

export function localOcrFromEnv(env: {
  NODE_ENV: string;
  DOCUMENT_LOCAL_OCR: "auto" | "tesseract" | "fake" | "none";
  TESSERACT_PATH: string;
}): LocalOcr | null {
  const tesseract = () => tesseractOcr({ bin: env.TESSERACT_PATH });
  switch (env.DOCUMENT_LOCAL_OCR) {
    case "tesseract":
      return tesseract();
    case "fake":
      return env.NODE_ENV === "production" ? null : fakeLocalOcr();
    case "none":
      return null;
    default:
      if (tesseractLanguages(env.TESSERACT_PATH).includes("eng")) return tesseract();
      return env.NODE_ENV === "production" ? null : fakeLocalOcr();
  }
}

// ------------------------------------------------------------------ the pass

/** The header of an Aadhaar letter or card (English and Hindi, as printed by UIDAI). */
const ID_HEADER =
  /government of india|भारत सरकार|unique identification authority|भारतीय विशिष्ट पहचान|\buidai\b/i;
const AADHAAR_WORD = /aadhaa?r|आधार|\buid\b|\bvid\b|enrol?ment no/i;
/** An Aadhaar-shaped number: three groups of 4 digits with spaces or hyphens. */
const GROUPED = /(?<!\d)(\d{4})[ -](\d{4})[ -](\d{4})(?!\d)/g;

/** The Aadhaar layout: the UIDAI / Government of India header and an Aadhaar-shaped number. */
export function identityLayout(text: string): boolean {
  return ID_HEADER.test(text) && new RegExp(GROUPED.source).test(standardDigits(text));
}

export type KeptLocalReason = "ID_LAYOUT" | "AADHAAR_QR" | "UNSURE_NUMBER";

export interface PreMask {
  /** What the local pass read, Aadhaar masked (used as the page text when kept local). */
  text: string;
  /** Lines of that text with their boxes (masked). */
  lines: Array<{ text: string; box: Box | null }>;
  /** Areas to black out before the page leaves (Aadhaar numbers and Aadhaar QR codes). */
  boxes: Box[];
  /** True: never send this page out; read it here only. */
  idLike: boolean;
  reasons: KeptLocalReason[];
  aadhaarCount: number;
}

const union = (boxes: Box[]): Box | null =>
  boxes.length
    ? {
        x1: Math.min(...boxes.map((b) => b.x1)),
        y1: Math.min(...boxes.map((b) => b.y1)),
        x2: Math.max(...boxes.map((b) => b.x2)),
        y2: Math.max(...boxes.map((b) => b.y2)),
      }
    : null;

/**
 * The local pass over one page image: OCR here, find Aadhaar numbers and QR codes, decide
 * whether the page may leave at all. Never sends anything anywhere.
 */
export async function localPreMask(
  ocr: LocalOcr,
  png: Buffer,
  hint: { fakeText?: string } = {},
): Promise<PreMask> {
  const ocrLines = await ocr.read(png, hint);
  let text = "";
  const spans: Array<{ start: number; end: number; box: Box }> = [];
  for (const line of ocrLines) {
    line.words.forEach((w, i) => {
      if (i > 0) text += " ";
      const start = text.length;
      text += w.text;
      spans.push({ start, end: text.length, box: w.box });
    });
    text += "\n";
  }
  text = text.replace(/\n+$/, "");
  const std = standardDigits(text);
  const qrs = await findQrCodes(png);
  const aadhaarQr = qrs.some((q) => q.aadhaarLike);
  const layout = identityLayout(text);

  let matches = findAadhaar(text, { identityDocument: layout || aadhaarQr });
  // Not sure: an Aadhaar-shaped number that passes the check but has no keyword near it, or
  // one with a keyword near it that fails the check (perhaps misread). Such pages stay here.
  let unsure = false;
  for (const m of std.matchAll(GROUPED)) {
    const start = m.index!;
    if (matches.some((x) => x.start <= start && start < x.end)) continue;
    const digits = `${m[1]}${m[2]}${m[3]}`;
    const around = std.slice(Math.max(0, start - 80), start + m[0].length + 80);
    if (/^[2-9]/.test(digits) && verhoeffValid(digits)) unsure = true;
    else if (AADHAAR_WORD.test(around)) unsure = true;
  }
  const reasons: KeptLocalReason[] = [];
  if (layout) reasons.push("ID_LAYOUT");
  if (aadhaarQr) reasons.push("AADHAAR_QR");
  if (unsure) reasons.push("UNSURE_NUMBER");
  const idLike = reasons.length > 0;
  if (idLike) matches = findAadhaar(text, { identityDocument: true });

  const boxes: Box[] = [];
  for (const m of matches) {
    const hit = union(spans.filter((s) => s.start < m.end && s.end > m.start).map((s) => s.box));
    if (hit) boxes.push(hit);
  }
  for (const q of qrs) if (q.aadhaarLike || idLike) boxes.push(q.box);

  const masked = maskAadhaar(text, { identityDocument: idLike }).text;
  const maskedLines = masked.split("\n");
  return {
    text: masked,
    lines: ocrLines.map((l, i) => ({
      text: maskedLines[i] ?? "",
      box: union(l.words.map((w) => w.box)),
    })),
    boxes,
    idLike,
    reasons,
    aadhaarCount: matches.length,
  };
}
