/**
 * Text helpers for documents (Prompt 8): standard digits, and the comparison used by the quote
 * rule (whitespace, case and digit-form differences are allowed, nothing else).
 */

/** Zero of each Indian script's digit block (Devanagari ... Malayalam). */
const DIGIT_ZEROS = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];

/** Replaces Indian-script digits (०-९, ૦-૯, ...) with 0-9; everything else stays. */
export function standardDigits(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const zero = DIGIT_ZEROS.find((z) => code >= z && code <= z + 9);
    out += zero === undefined ? ch : String(code - zero);
  }
  return out;
}

/** Zero-width and soft characters that OCR and PDFs leave inside words. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

/** The form two texts are compared in: standard digits, lower case, single spaces. */
export function comparable(text: string): string {
  return standardDigits(text.normalize("NFC"))
    .replace(INVISIBLE, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The quote rule: a value may only be kept if its exact quote appears on its page. Whitespace,
 * letter case and digit forms may differ; nothing else may (no fuzzy matching).
 */
export function quoteOnPage(quote: string, pageText: string): boolean {
  const q = comparable(quote);
  if (q.length < 2) return false;
  return comparable(pageText).includes(q);
}

/** Where a quote sits in the page text (for highlighting), or null. */
export function quoteRange(quote: string, pageText: string): { start: number; end: number } | null {
  const q = comparable(quote);
  if (!q) return null;
  // Map positions of the comparable text back to the original text.
  const map: number[] = [];
  let built = "";
  let lastSpace = true;
  const src = pageText.normalize("NFC");
  for (let i = 0; i < src.length; i++) {
    let ch = standardDigits(src[i]!).replace(INVISIBLE, "");
    if (!ch) continue;
    ch = ch
      .replace(/[\u2018\u2019]/, "'")
      .replace(/[\u201c\u201d]/, '"')
      .replace(/[\u2013\u2014]/, "-")
      .toLowerCase();
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      ch = " ";
      lastSpace = true;
    } else lastSpace = false;
    built += ch;
    for (let k = 0; k < ch.length; k++) map.push(i);
  }
  const at = built.indexOf(q);
  if (at < 0) return null;
  return { start: map[at]!, end: map[at + q.length - 1]! + 1 };
}
