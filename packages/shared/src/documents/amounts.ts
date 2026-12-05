import { standardDigits } from "./text.ts";

/**
 * Amounts as written in Indian documents (Prompt 8), always returned in paise (bigint):
 * "₹ 1,25,00,000/-", "Rs. 85 lakh", "1.25 Cr", "Rupees One Crore Twenty Five Lakh only",
 * "एक करोड़ पच्चीस लाख रुपये". When a value has both figures and words, they must agree;
 * otherwise the field is flagged WORDS_MISMATCH for a person.
 */

const SCALE: Record<string, bigint> = {
  hundred: 100n,
  thousand: 1_000n,
  lakh: 1_00_000n,
  lakhs: 1_00_000n,
  lac: 1_00_000n,
  lacs: 1_00_000n,
  crore: 1_00_00_000n,
  crores: 1_00_00_000n,
  cr: 1_00_00_000n,
  सौ: 100n,
  हज़ार: 1_000n,
  हजार: 1_000n,
  लाख: 1_00_000n,
  करोड़: 1_00_00_000n,
  करोड: 1_00_00_000n,
};

const EN_UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

/** Hindi number words 1-99 (the common forms). */
const HI_WORDS = [
  "",
  "एक",
  "दो",
  "तीन",
  "चार",
  "पांच",
  "छह",
  "सात",
  "आठ",
  "नौ",
  "दस",
  "ग्यारह",
  "बारह",
  "तेरह",
  "चौदह",
  "पंद्रह",
  "सोलह",
  "सत्रह",
  "अठारह",
  "उन्नीस",
  "बीस",
  "इक्कीस",
  "बाईस",
  "तेईस",
  "चौबीस",
  "पच्चीस",
  "छब्बीस",
  "सत्ताईस",
  "अट्ठाईस",
  "उनतीस",
  "तीस",
  "इकतीस",
  "बत्तीस",
  "तैंतीस",
  "चौंतीस",
  "पैंतीस",
  "छत्तीस",
  "सैंतीस",
  "अड़तीस",
  "उनतालीस",
  "चालीस",
  "इकतालीस",
  "बयालीस",
  "तैंतालीस",
  "चवालीस",
  "पैंतालीस",
  "छियालीस",
  "सैंतालीस",
  "अड़तालीस",
  "उनचास",
  "पचास",
  "इक्यावन",
  "बावन",
  "तिरेपन",
  "चौवन",
  "पचपन",
  "छप्पन",
  "सत्तावन",
  "अट्ठावन",
  "उनसठ",
  "साठ",
  "इकसठ",
  "बासठ",
  "तिरेसठ",
  "चौंसठ",
  "पैंसठ",
  "छियासठ",
  "सड़सठ",
  "अड़सठ",
  "उनहत्तर",
  "सत्तर",
  "इकहत्तर",
  "बहत्तर",
  "तिहत्तर",
  "चौहत्तर",
  "पचहत्तर",
  "छिहत्तर",
  "सतहत्तर",
  "अठहत्तर",
  "उन्यासी",
  "अस्सी",
  "इक्यासी",
  "बयासी",
  "तिरासी",
  "चौरासी",
  "पचासी",
  "छियासी",
  "सत्तासी",
  "अट्ठासी",
  "नवासी",
  "नब्बे",
  "इक्यानबे",
  "बानबे",
  "तिरानबे",
  "चौरानबे",
  "पचानबे",
  "छियानबे",
  "सत्तानबे",
  "अट्ठानबे",
  "निन्यानबे",
];
const HI_UNITS: Record<string, number> = Object.fromEntries(
  HI_WORDS.map((w, i) => [w, i] as const).filter(([w]) => w),
);
HI_UNITS["पाँच"] = 5;
HI_UNITS["छः"] = 6;

/** Number words (English or Hindi, Indian scales) to a whole number of rupees, or null. */
export function wordsToRupees(input: string): bigint | null {
  const tokens = input
    .toLowerCase()
    .replace(/[,\-]/g, " ")
    .replace(/\b(rupees?|rs\.?|inr|only|and|paise)\b|रुपये|रुपए|रूपये|मात्र|केवल|सिर्फ़/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return null;
  let total = 0n;
  let current = 0n;
  let any = false;
  for (const t of tokens) {
    if (t in EN_UNITS) {
      current += BigInt(EN_UNITS[t]!);
      any = true;
    } else if (t in HI_UNITS) {
      current += BigInt(HI_UNITS[t]!);
      any = true;
    } else if (t in SCALE) {
      const scale = SCALE[t]!;
      if (scale === 100n) current = (current || 1n) * 100n;
      else {
        total += (current || 1n) * scale;
        current = 0n;
      }
      any = true;
    } else {
      return null;
    }
  }
  return any ? total + current : null;
}

/** Figures (with Indian grouping and lakh/crore words) to paise, or null. */
export function figuresToPaise(input: string): bigint | null {
  const s = standardDigits(input)
    .replace(/₹|rs\.?|inr|rupees?|\/-|रु\.?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m =
    /(\d[\d,]*(?:\.\d+)?)\s*(crores?|cr\.?|lakhs?|lacs?|lac|l|thousand|k|करोड़|करोड|लाख|हज़ार|हजार)?(?![\p{L}\p{M}])/iu.exec(
      s,
    );
  if (!m) return null;
  const num = m[1]!.replace(/,/g, "");
  const [whole, frac = ""] = num.split(".");
  const unit = (m[2] ?? "").toLowerCase().replace(/\.$/, "");
  const scale = /^(crores?|cr|करोड़|करोड)$/.test(unit)
    ? 1_00_00_000n
    : /^(lakhs?|lacs?|lac|l|लाख)$/.test(unit)
      ? 1_00_000n
      : /^(thousand|k|हज़ार|हजार)$/.test(unit)
        ? 1_000n
        : 1n;
  // Paise exactly: (whole + frac) * scale * 100, with no floating point.
  const fracDigits = frac.slice(0, 8);
  const denom = 10n ** BigInt(fracDigits.length);
  const value = (BigInt(whole || "0") * denom + BigInt(fracDigits || "0")) * scale * 100n;
  if (value % denom !== 0n) return null; // more precision than paise
  return value / denom;
}

export interface ParsedAmount {
  paise: bigint;
  /** Figures and words disagree. */
  wordsMismatch: boolean;
  fromWords: boolean;
}

/** Reads an amount: figures, words or both (words in brackets are cross-checked). */
export function parseAmount(input: string): ParsedAmount | null {
  const words = /\(([^)]*)\)/.exec(input)?.[1] ?? null;
  const figuresPart = words ? input.replace(/\([^)]*\)/, " ") : input;
  const fig = /\d|[०-९]/.test(figuresPart) ? figuresToPaise(figuresPart) : null;
  const fromWords = wordsToRupees(words ?? (fig === null ? input : ""));
  if (fig !== null) {
    const mismatch = words !== null && fromWords !== null && fromWords * 100n !== fig;
    return { paise: fig, wordsMismatch: mismatch, fromWords: false };
  }
  if (fromWords !== null) return { paise: fromWords * 100n, wordsMismatch: false, fromWords: true };
  return null;
}

/** Percent as basis points ("10%" -> 1000, "12.5 %" -> 1250), or null. */
export function parsePercentBps(input: string): number | null {
  const m = /(\d+(?:\.\d{1,2})?)\s*(%|percent|प्रतिशत|टक्के)/i.exec(standardDigits(input));
  if (!m) return null;
  const [w, f = ""] = m[1]!.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
}
