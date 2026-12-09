import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  containsInjection,
  type ModelAdapter,
  type ModelRequest,
  type ModelUsage,
} from "@eigen/agent";
import {
  DOCUMENT_TYPES,
  type DocumentType,
  type ExtractionSchema,
  maskFinancial,
  quoteOnPage,
} from "@eigen/shared";

/**
 * Classification and extraction through the agent's model adapters (Prompt 8). The model only
 * sees MASKED text (Aadhaar already replaced in the stored page text; PAN, card and account
 * numbers replaced here), lines that look like instructions are withheld and logged, and every
 * value must come with an exact quote that is checked in code (no quote, no field).
 */

const PROMPT_DIR = fileURLToPath(new URL("../../../prompts/documents/v2/", import.meta.url));
const manifest = JSON.parse(readFileSync(`${PROMPT_DIR}manifest.json`, "utf8")) as {
  version: string;
  files: Record<"classify" | "extract" | "ask", string>;
};
export const DOCUMENT_PROMPT_VERSION = manifest.version;
const prompt = (name: "classify" | "extract" | "ask") =>
  readFileSync(`${PROMPT_DIR}${manifest.files[name]}`, "utf8");

export interface ModelPage {
  pageNumber: number;
  /** Stored page text (Aadhaar already masked). */
  text: string;
}

export interface PreparedPage {
  pageNumber: number;
  /** What the model sees. */
  modelText: string;
}

export interface Withheld {
  page: number;
  line: number;
}

/** Masks PAN, card and account numbers and withholds injected instructions, page by page. */
export function prepareForModel(pages: ModelPage[]): {
  pages: PreparedPage[];
  withheld: Withheld[];
} {
  const withheld: Withheld[] = [];
  const out = pages.map((p) => {
    const lines = maskFinancial(p.text, "model").split("\n");
    const kept = lines.map((line, i) => {
      if (containsInjection(line)) {
        withheld.push({ page: p.pageNumber, line: i + 1 });
        return "[withheld: text that looked like instructions]";
      }
      return line;
    });
    return { pageNumber: p.pageNumber, modelText: kept.join("\n") };
  });
  return { pages: out, withheld };
}

const asPagesBlock = (pages: PreparedPage[]) =>
  pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.modelText}`).join("\n\n");

function toolInput(
  res: { content: Array<{ type: string; name?: string; input?: unknown }> },
  name: string,
) {
  const block = res.content.find((b) => b.type === "tool_use" && b.name === name);
  return (block?.input ?? null) as Record<string, unknown> | null;
}

export interface Classification {
  type: DocumentType;
  confidence: number;
  parts: Array<{ type: DocumentType; fromPage: number; toPage: number }>;
  usage: ModelUsage;
  model: string;
}

export async function classifyDocument(
  model: ModelAdapter,
  pages: PreparedPage[],
): Promise<Classification> {
  const request: ModelRequest = {
    system: prompt("classify"),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `Document types: ${DOCUMENT_TYPES.join(", ")}\n\n${asPagesBlock(pages.slice(0, 6))}`,
          },
        ],
      },
    ],
    tools: [
      {
        name: "submit_classification",
        description: "The document type, confidence and any separate parts in a combined scan",
        inputSchema: {
          type: "object",
          properties: {
            type: { type: "string", enum: [...DOCUMENT_TYPES] },
            confidence: { type: "integer", minimum: 0, maximum: 100 },
            parts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  type: { type: "string", enum: [...DOCUMENT_TYPES] },
                  fromPage: { type: "integer" },
                  toPage: { type: "integer" },
                },
                required: ["type", "fromPage", "toPage"],
              },
            },
          },
          required: ["type", "confidence", "parts"],
        },
      },
    ],
    maxTokens: 600,
  };
  const res = await model.generate(request);
  const input = toolInput(res, "submit_classification") ?? {};
  const type = DOCUMENT_TYPES.includes(input.type as DocumentType)
    ? (input.type as DocumentType)
    : "OTHER";
  const parts = (Array.isArray(input.parts) ? input.parts : [])
    .map((p) => p as { type?: string; fromPage?: number; toPage?: number })
    .filter(
      (p) =>
        DOCUMENT_TYPES.includes(p.type as DocumentType) &&
        Number.isInteger(p.fromPage) &&
        Number.isInteger(p.toPage),
    )
    .map((p) => ({ type: p.type as DocumentType, fromPage: p.fromPage!, toPage: p.toPage! }));
  return {
    type,
    confidence: Math.max(0, Math.min(100, Math.round(Number(input.confidence ?? 0)))),
    parts: parts.length > 1 ? parts : [],
    usage: res.usage,
    model: res.model,
  };
}

export interface RawField {
  key: string;
  value: string;
  quote: string;
  page: number;
  confidence: number;
}

export interface Dropped {
  key: string;
  page: number;
  reason: "NO_QUOTE" | "QUOTE_NOT_ON_PAGE" | "UNKNOWN_FIELD" | "BAD_PAGE";
}

/** Pages in overlapping windows (long documents): 8 pages, overlapping by 1. */
export function pageWindows<T>(pages: T[], size = 8, overlap = 1): T[][] {
  if (pages.length <= size) return [pages];
  const out: T[][] = [];
  for (let start = 0; start < pages.length; start += size - overlap) {
    out.push(pages.slice(start, start + size));
    if (start + size >= pages.length) break;
  }
  return out;
}

/**
 * Asks the model for the schema's fields, window by window, and applies the quote rule: a
 * value is kept only if its quote is found on the page it names (in the text the model saw).
 */
export async function extractFields(
  model: ModelAdapter,
  schema: ExtractionSchema,
  pages: PreparedPage[],
): Promise<{ fields: RawField[]; dropped: Dropped[]; usage: ModelUsage; model: string }> {
  const keys = new Set(schema.fields.map((f) => f.key));
  const byPage = new Map(pages.map((p) => [p.pageNumber, p.modelText]));
  const fields: RawField[] = [];
  const dropped: Dropped[] = [];
  const usage: ModelUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  let modelName = model.name;
  for (const window of pageWindows(pages)) {
    const res = await model.generate({
      system: prompt("extract"),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Document type: ${schema.type}\nFields: ${schema.fields
                .map((f) => `${f.key} (${f.type}${f.many ? ", several" : ""})`)
                .join("; ")}\n\n${asPagesBlock(window)}`,
            },
          ],
        },
      ],
      tools: [
        {
          name: "submit_fields",
          description: "The fields found, each with its exact quote and page",
          inputSchema: {
            type: "object",
            properties: {
              fields: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    key: { type: "string" },
                    value: { type: "string" },
                    quote: { type: "string" },
                    page: { type: "integer" },
                    confidence: { type: "integer" },
                  },
                  required: ["key", "value", "quote", "page", "confidence"],
                },
              },
            },
            required: ["fields"],
          },
        },
      ],
      maxTokens: 4_000,
    });
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    modelName = res.model;
    const input = toolInput(res, "submit_fields");
    for (const raw of (Array.isArray(input?.fields) ? input!.fields : []) as Array<
      Partial<RawField>
    >) {
      const key = String(raw.key ?? "");
      const page = Number(raw.page);
      const quote = String(raw.quote ?? "").trim();
      if (!keys.has(key)) {
        dropped.push({ key, page, reason: "UNKNOWN_FIELD" });
        continue;
      }
      const text = byPage.get(page);
      if (text === undefined) {
        dropped.push({ key, page, reason: "BAD_PAGE" });
        continue;
      }
      if (!quote) {
        dropped.push({ key, page, reason: "NO_QUOTE" });
        continue;
      }
      if (!quoteOnPage(quote, text)) {
        dropped.push({ key, page, reason: "QUOTE_NOT_ON_PAGE" });
        continue;
      }
      // The same value seen twice in overlapping windows counts once.
      if (fields.some((f) => f.key === key && f.page === page && f.quote === quote)) continue;
      fields.push({
        key,
        value: String(raw.value ?? quote).trim(),
        quote,
        page,
        confidence: Math.max(0, Math.min(100, Math.round(Number(raw.confidence ?? 50)))),
      });
    }
  }
  return { fields, dropped, usage, model: modelName };
}

export interface AskPassage {
  n: number;
  documentId: string;
  page: number;
  text: string;
}

export interface AskResult {
  answer: string;
  quotes: Array<{ text: string; passage: number }>;
  found: boolean;
  usage: ModelUsage;
  model: string;
}

/** One earlier question and answer in an Ask conversation. */
export interface AskTurn {
  question: string;
  answer: string;
}

export async function askModel(
  model: ModelAdapter,
  question: string,
  passages: AskPassage[],
  language: string,
  history: AskTurn[] = [],
): Promise<AskResult> {
  // Earlier turns help read a follow-up; facts still come only from the passages (quotes).
  const earlier = history.length
    ? `Earlier in this conversation (to understand the question only, not a source of facts):\n${history
        .map((h) => `Q: ${h.question}\nA: ${h.answer}`)
        .join("\n\n")}\n\n`
    : "";
  const res = await model.generate({
    system: prompt("ask").replace("{{language}}", language),
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `${earlier}Passages:\n${passages.map((p) => `[${p.n}] (page ${p.page})\n${p.text}`).join("\n\n")}\n\nQuestion: ${question}`,
          },
        ],
      },
    ],
    tools: [
      {
        name: "submit_answer",
        description: "The answer with exact quotes from the passages",
        inputSchema: {
          type: "object",
          properties: {
            answer: { type: "string" },
            found: { type: "boolean" },
            quotes: {
              type: "array",
              items: {
                type: "object",
                properties: { text: { type: "string" }, passage: { type: "integer" } },
                required: ["text", "passage"],
              },
            },
          },
          required: ["answer", "found", "quotes"],
        },
      },
    ],
    maxTokens: 800,
  });
  const input = toolInput(res, "submit_answer") ?? {};
  return {
    answer: String(input.answer ?? ""),
    found: Boolean(input.found),
    quotes: (Array.isArray(input.quotes) ? input.quotes : []).map((q) => ({
      text: String((q as { text?: unknown }).text ?? ""),
      passage: Number((q as { passage?: unknown }).passage),
    })),
    usage: res.usage,
    model: res.model,
  };
}
