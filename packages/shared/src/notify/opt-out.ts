import { OPT_IN_WORDS, OPT_OUT_WORDS } from "./opt-out-words.ts";

/** Lower case, trimmed, single spaces, without surrounding punctuation or emoji. */
export function normalizeReply(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s\u200B]+/g, " ")
    .replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, "")
    .trim();
}

const OUT = new Set(OPT_OUT_WORDS.map(normalizeReply));
const IN = new Set(OPT_IN_WORDS.map(normalizeReply));

/** "OPT_OUT", "OPT_IN" or null for an ordinary message. */
export function detectOptKeyword(text: string | null | undefined): "OPT_OUT" | "OPT_IN" | null {
  if (!text) return null;
  const n = normalizeReply(text);
  if (!n || n.length > 40) return null;
  if (OUT.has(n)) return "OPT_OUT";
  if (IN.has(n)) return "OPT_IN";
  return null;
}
