import { standardDigits } from "@eigen/shared";
import type { Box } from "./image.ts";

/**
 * Reading pages (Prompt 8). TEXT_LAYER for digital PDFs (nothing leaves our servers), SARVAM
 * Document AI over HTTP for scans and Indian languages, FAKE for tests and demos (reads text
 * embedded in the test files). The reader is chosen per page.
 *
 * Privacy: the OCR provider sees the page image BEFORE our Aadhaar masking (the number has to
 * be read before it can be found). docs/architecture.md records each provider's retention terms.
 */

export interface ReadBlock {
  text: string;
  box: Box | null;
}

export interface ReadPage {
  pageNumber: number;
  text: string;
  markdown: string;
  method: "TEXT_LAYER" | "SARVAM" | "FAKE";
  language: string;
  blocks: ReadBlock[];
}

export interface ReadInput {
  bytes: Uint8Array;
  contentType: string;
  /** 1-based page numbers to read (scanned pages of a PDF, or all pages of an image). */
  pages: number[];
  language?: string;
  /** For PDFs with a password (never stored). */
  password?: string;
}

export interface DocumentReader {
  readonly method: "SARVAM" | "FAKE";
  readonly configured: boolean;
  read(input: ReadInput, onProgress?: (done: number) => Promise<void>): Promise<ReadPage[]>;
}

export class ReaderUnavailable extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds = 60,
  ) {
    super(message);
    this.name = "ReaderUnavailable";
  }
}

const SCRIPTS: Array<[RegExp, string]> = [
  [/[઀-૿]/g, "gu"],
  [/[ঀ-৿]/g, "bn"],
  [/[஀-௿]/g, "ta"],
  [/[ఀ-౿]/g, "te"],
  [/[ಀ-೿]/g, "kn"],
  [/[ഀ-ൿ]/g, "ml"],
  [/[਀-੿]/g, "pa"],
  [/[଀-୿]/g, "or"],
];
const MARATHI = /(आहे|आणि|च्या|मध्ये|यांच्या|करण्यात|नाही|झाले|करार|दिनांक)/g;
const HINDI = /(है|और|के|की|में|नहीं|किया|गया|अनुबंध|दिनांक)/g;

/** Language of a page from its script (Devanagari: Marathi or Hindi by common words). */
export function detectPageLanguage(text: string): string {
  const letters = text.replace(/[\s\d\p{P}]/gu, "").length || 1;
  const deva = (text.match(/[ऀ-ॿ]/g) ?? []).length;
  let best: [string, number] = ["en", 0];
  for (const [re, lang] of SCRIPTS) {
    const n = (text.match(re) ?? []).length;
    if (n > best[1]) best = [lang, n];
  }
  if (deva > best[1] && deva / letters > 0.2) {
    const mr = (text.match(MARATHI) ?? []).length;
    const hi = (text.match(HINDI) ?? []).length;
    return mr > hi ? "mr" : "hi";
  }
  if (best[1] / letters > 0.2) return best[0];
  return "en";
}

/** Plain text from markdown (tables kept as rows of cells). */
export function markdownToText(md: string): string {
  return md
    .replace(/<\/?(table|thead|tbody|tr)[^>]*>/gi, "\n")
    .replace(/<\/?t[dh][^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

// ------------------------------------------------------------------ FAKE

/** Text embedded in test files: PNG tEXt "eigen-fake-text" or PDF keywords. JSON: string[] (pages). */
export function embeddedFakeText(bytes: Uint8Array): string[] | null {
  const buf = Buffer.from(bytes);
  const marker = "eigen-fake-text";
  const at = buf.indexOf(marker);
  if (at < 0) return null;
  // PNG tEXt: keyword\0text ; PDF keywords: eigen-fake-text:<base64>
  const rest = buf.subarray(at + marker.length, at + marker.length + 400_000).toString("latin1");
  const m = /^[\0:]([A-Za-z0-9+/=]+)/.exec(rest);
  if (!m) return null;
  try {
    const pages = JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8")) as unknown;
    return Array.isArray(pages) ? pages.map(String) : null;
  } catch {
    return null;
  }
}

export interface FakeReader extends DocumentReader {
  /** Pages read so far (to prove caching and "never read twice"). */
  calls: number;
  /** Simulate rate limits / outages. */
  failNext: number;
}

export function fakeReader(): FakeReader {
  const r: FakeReader = {
    method: "FAKE",
    configured: true,
    calls: 0,
    failNext: 0,
    async read(input, onProgress) {
      if (r.failNext > 0) {
        r.failNext--;
        throw new ReaderUnavailable("fake reader busy", 1);
      }
      const texts = embeddedFakeText(input.bytes) ?? [];
      const out: ReadPage[] = [];
      for (const [i, p] of input.pages.entries()) {
        r.calls++;
        const text = texts[p - 1] ?? "";
        const lines = text.split("\n");
        out.push({
          pageNumber: p,
          text,
          markdown: text,
          method: "FAKE",
          language: detectPageLanguage(text),
          // One block per line, stacked down the page (so masking boxes are realistic).
          blocks: lines.map((line, n) => ({
            text: line,
            box: {
              x1: 0.05,
              y1: (n + 1) / (lines.length + 2),
              x2: 0.95,
              y2: (n + 1.8) / (lines.length + 2),
            },
          })),
        });
        await onProgress?.(i + 1);
      }
      return out;
    },
  };
  return r;
}

// ------------------------------------------------------------------ SARVAM

const SARVAM_LANG: Record<string, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
  gu: "gu-IN",
  ta: "ta-IN",
  te: "te-IN",
  kn: "kn-IN",
  bn: "bn-IN",
  ml: "ml-IN",
  pa: "pa-IN",
  or: "od-IN",
};

/**
 * Sarvam Document AI (docs.sarvam.ai, read 5 December 2026): POST /doc-ai/v1/job/parse
 * (multipart: file, language, output_format, model; Idempotency-Key header) -> job_id; poll
 * GET /doc-ai/v1/job/{id}/status until completed / partially_completed / failed / rejected
 * (usage.pages_processed for progress); GET /doc-ai/v1/job/{id}/results for page blocks
 * (text, layout_tag, reading_order, bbox_norm). At most 20 pages per job: callers send parts
 * of 10 pages. 429 means wait Retry-After seconds. Jobs are kept 8 days by Sarvam.
 */
export function sarvamReader(options: {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  timeoutMs?: number;
}): DocumentReader {
  const base = (options.baseUrl ?? "https://api.sarvam.ai").replace(/\/$/, "");
  const f = options.fetchImpl ?? fetch;
  const headers = { "api-subscription-key": options.apiKey };
  const check = async (res: Response) => {
    if (res.status === 429 || res.status === 503) {
      throw new ReaderUnavailable(
        "sarvam busy",
        Number(res.headers.get("retry-after") ?? 30) || 30,
      );
    }
    if (!res.ok) throw new Error(`sarvam ${res.status}`);
    return res.json() as Promise<Record<string, unknown>>;
  };
  return {
    method: "SARVAM",
    configured: Boolean(options.apiKey),
    async read(input, onProgress) {
      const form = new FormData();
      const name = input.contentType === "application/pdf" ? "part.pdf" : "page.png";
      form.append("file", new Blob([input.bytes], { type: input.contentType }), name);
      form.append("language", SARVAM_LANG[input.language ?? ""] ?? "indic");
      form.append("output_format", "md");
      form.append("model", "sarvam-vision-v1");
      const created = await check(
        await f(`${base}/doc-ai/v1/job/parse`, {
          method: "POST",
          headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
          body: form,
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        }),
      );
      const jobId = String(created.job_id);
      const started = Date.now();
      let status = String(created.status ?? "pending");
      while (!["completed", "partially_completed", "failed", "rejected"].includes(status)) {
        if (Date.now() - started > (options.timeoutMs ?? 10 * 60_000))
          throw new ReaderUnavailable("sarvam job timed out");
        await new Promise((r) => setTimeout(r, options.pollMs ?? 3_000));
        const s = await check(await f(`${base}/doc-ai/v1/job/${jobId}/status`, { headers }));
        status = String(s.status);
        const usage = (s.usage ?? {}) as { pages_processed?: number };
        await onProgress?.(usage.pages_processed ?? 0);
      }
      if (status === "failed" || status === "rejected") throw new Error(`sarvam job ${status}`);
      const results = await check(await f(`${base}/doc-ai/v1/job/${jobId}/results`, { headers }));
      const docs = (results.documents ?? []) as Array<{
        pages?: Array<{
          page_num: number;
          blocks?: Array<{ text?: string; reading_order?: number; bbox_norm?: number[] }>;
        }>;
      }>;
      const pages = docs[0]?.pages ?? [];
      return pages.map((p, i) => {
        const blocks = [...(p.blocks ?? [])].sort(
          (a, b) => (a.reading_order ?? 0) - (b.reading_order ?? 0),
        );
        const markdown = blocks.map((b) => b.text ?? "").join("\n\n");
        const text = markdownToText(markdown);
        return {
          pageNumber: input.pages[i] ?? p.page_num,
          text,
          markdown,
          method: "SARVAM" as const,
          language: detectPageLanguage(text),
          blocks: blocks.map((b) => ({
            text: markdownToText(b.text ?? ""),
            box:
              b.bbox_norm && b.bbox_norm.length === 4
                ? {
                    x1: b.bbox_norm[0]!,
                    y1: b.bbox_norm[1]!,
                    x2: b.bbox_norm[2]!,
                    y2: b.bbox_norm[3]!,
                  }
                : null,
          })),
        };
      });
    },
  };
}

/** A page from the text layer is used when it has real text (a digital PDF page). */
export function hasUsableText(text: string): boolean {
  return standardDigits(text).replace(/\s/g, "").length >= 40;
}
