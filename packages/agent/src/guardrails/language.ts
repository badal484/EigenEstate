import type { Locale } from "@eigen/shared";

/**
 * Detects the language and writing style of a customer message: the script first (Unicode
 * blocks), then marker words for Hindi/Marathi in Devanagari and for Roman (Latin-letter)
 * Hindi, Marathi and Tamil. Mixed Hindi-English ("Hinglish") is reported as Hindi in Latin
 * letters with `mixed: true`. The model is also told to mirror the customer's style.
 */
export type Script = "latin" | "native";

export interface DetectedLanguage {
  locale: Locale;
  script: Script;
  mixed: boolean;
  /** 0..1: how sure the detector is (short messages like "ok" are not clear). */
  confidence: number;
  /** Latin letters only: the share of words that belong to the language found (0..1). */
  share?: number;
}

const BLOCKS: Array<[number, number, Locale]> = [
  [0x0900, 0x097f, "hi"], // Devanagari (Hindi or Marathi, decided below)
  [0x0980, 0x09ff, "bn"],
  [0x0a00, 0x0a7f, "pa"],
  [0x0a80, 0x0aff, "gu"],
  [0x0b00, 0x0b7f, "or"],
  [0x0b80, 0x0bff, "ta"],
  [0x0c00, 0x0c7f, "te"],
  [0x0c80, 0x0cff, "kn"],
  [0x0d00, 0x0d7f, "ml"],
];

const MARATHI_DEVANAGARI = [
  "आहे",
  "आहेत",
  "मला",
  "पाहिजे",
  "तुम्ही",
  "आणि",
  "नाही",
  "काय",
  "कुठे",
  "किती",
  "आम्ही",
  "हवा",
  "हवे",
  "मध्ये",
  "साठी",
  "घर",
  "बघायचे",
];
const HINDI_DEVANAGARI = [
  "है",
  "हैं",
  "मुझे",
  "चाहिए",
  "आप",
  "और",
  "नहीं",
  "क्या",
  "कहाँ",
  "कितना",
  "कितने",
  "में",
  "के",
  "का",
  "की",
  "हम",
  "दिखाइए",
];
const ROMAN_HINDI = new Set([
  "hai",
  "hain",
  "kya",
  "mujhe",
  "muje",
  "chahiye",
  "chaiye",
  "nahi",
  "nahin",
  "kitna",
  "kitne",
  "kitni",
  "mein",
  "mai",
  "main",
  "ka",
  "ki",
  "ke",
  "aur",
  "ghar",
  "dikhao",
  "dikhaiye",
  "bhai",
  "ji",
  "haan",
  "han",
  "theek",
  "thik",
  "accha",
  "acha",
  "kab",
  "kahan",
  "kaha",
  "wala",
  "wali",
  "se",
  "tak",
  "hum",
  "aap",
  "apka",
  "aapka",
  "batao",
  "bataiye",
  "kuch",
  "koi",
  "abhi",
  "kal",
  "chahte",
  "chahta",
  "chahti",
  "dekhna",
  "dekh",
  "sakte",
  "sakta",
  "milega",
  "milegi",
  "hoga",
  "hogi",
  "liye",
  "yeh",
  "ye",
  "woh",
  "wo",
  "par",
  "pe",
  "ko",
  "bhi",
  "karna",
  "karo",
  "kijiye",
  "lena",
  "chalega",
  "zaroor",
  "zarur",
  "shukriya",
  "dhanyavad",
  "namaste",
  "kaise",
  "kaisa",
  "ho",
  // Everyday call words (12 Dec call: "Sahab boliye Sahab", "Bolein", "Tabhi" read as English).
  "sahab",
  "saab",
  "sahib",
  "saheb",
  "haanji",
  "hanji",
  "haa",
  "bol",
  "bolo",
  "boliye",
  "boliyega",
  "bolein",
  "bolen",
  "bolna",
  "bola",
  "boli",
  "suniye",
  "suno",
  "sunao",
  "samjha",
  "samjhe",
  "samajh",
  "samjho",
  "matlab",
  "bilkul",
  "jaldi",
  "thoda",
  "thodi",
  "zyada",
  "jyada",
  "bahut",
  "bohot",
  "bahot",
  "acchi",
  "achhi",
  "achha",
  "achcha",
  "tabhi",
  "kabhi",
  "sabhi",
  "phir",
  "baad",
  "pehle",
  "pahle",
  "baat",
  "bataye",
  "batayiye",
  "dijiye",
  "dena",
  "dedo",
  "lijiye",
  "rahiye",
  "rukiye",
  "ruko",
  "raha",
  "rahi",
  "rahe",
  "tha",
  "thi",
  "hoon",
  "hu",
  "gaya",
  "gayi",
  "gaye",
  "karenge",
  "karunga",
  "karungi",
  "karte",
  "karta",
  "karti",
  "kar",
  "chalo",
  "chaliye",
  "yaar",
  "arre",
  "arey",
  "kaun",
  "kon",
  "kaunsa",
  "kyun",
  "kyon",
  "kyu",
  "kidhar",
  "idhar",
  "udhar",
  "yahan",
  "yaha",
  "wahan",
  "waha",
  "mera",
  "meri",
  "mere",
  "tera",
  "tumhara",
  "hamara",
  "aapko",
  "mujhko",
  "humko",
  "usko",
  "unko",
  "isko",
  "paisa",
  "pata",
]);
const ROMAN_MARATHI = new Set([
  "ahe",
  "aahe",
  "ahet",
  "mala",
  "pahije",
  "pahijel",
  "tumhi",
  "ani",
  "aani",
  "nahi",
  "kay",
  "kuthe",
  "kiti",
  "amhi",
  "hava",
  "have",
  "madhe",
  "sathi",
  "baghaycha",
  "sanga",
  "kara",
  "dhanyawad",
  "kasa",
  "kashi",
  "chalel",
]);
const ROMAN_TAMIL = new Set([
  "vanakkam",
  "enna",
  "irukku",
  "venum",
  "vendum",
  "illa",
  "illai",
  "seri",
  "romba",
  "evlo",
  "evvalavu",
  "enga",
  "veedu",
  "nandri",
  "paakanum",
  "sollunga",
  "konjam",
  "ungal",
  "naan",
  "neenga",
]);
const ENGLISH = new Set([
  "the",
  "is",
  "are",
  "i",
  "want",
  "need",
  "a",
  "an",
  "flat",
  "apartment",
  "please",
  "what",
  "price",
  "available",
  "budget",
  "visit",
  "site",
  "how",
  "much",
  "in",
  "for",
  "my",
  "me",
  "you",
  "can",
  "show",
  "under",
  "near",
  "with",
  "and",
  "to",
  "of",
  "when",
  "where",
  "thanks",
  "thank",
  "hello",
  "hi",
  "yes",
  "no",
  "book",
  "options",
  "looking",
]);

export function detectLanguage(text: string): DetectedLanguage {
  const counts = new Map<Locale, number>();
  let latin = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      latin++;
      continue;
    }
    const block = BLOCKS.find(([lo, hi]) => code >= lo && code <= hi);
    if (block) counts.set(block[2], (counts.get(block[2]) ?? 0) + 1);
  }
  const native = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (native && native[1] >= latin) {
    let locale = native[0];
    if (locale === "hi") {
      const mr = MARATHI_DEVANAGARI.filter((w) => text.includes(w)).length;
      const hi = HINDI_DEVANAGARI.filter((w) => text.includes(w)).length;
      if (mr > hi) locale = "mr";
    }
    return { locale, script: "native", mixed: latin > 0, confidence: Math.min(1, native[1] / 6) };
  }
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (!words.length) return { locale: "en", script: "latin", mixed: false, confidence: 0 };
  const hi = words.filter((w) => ROMAN_HINDI.has(w)).length;
  const mr = words.filter((w) => ROMAN_MARATHI.has(w)).length;
  const ta = words.filter((w) => ROMAN_TAMIL.has(w)).length;
  const en = words.filter((w) => ENGLISH.has(w)).length;
  const best = Math.max(hi, mr, ta);
  const share = best / words.length;
  const confidence = Math.min(1, words.length / 4);
  if (best === 0 || share < 0.15)
    return { locale: "en", script: "latin", mixed: false, confidence };
  const locale: Locale = ta === best ? "ta" : mr === best && mr > hi ? "mr" : "hi";
  return { locale, script: "latin", mixed: en > 0, confidence, share };
}

/** Plain-English description used in the prompt ("Hindi written in Latin letters, mixed with English"). */
export function describeStyle(d: Pick<DetectedLanguage, "locale" | "script" | "mixed">): string {
  const names: Record<string, string> = {
    en: "English",
    hi: "Hindi",
    mr: "Marathi",
    gu: "Gujarati",
    ta: "Tamil",
    te: "Telugu",
    kn: "Kannada",
    bn: "Bengali",
    ml: "Malayalam",
    pa: "Punjabi",
    or: "Odia",
  };
  const name = names[d.locale] ?? "English";
  if (d.locale === "en") return "English";
  if (d.script === "latin") {
    return d.mixed
      ? `${name} written in Latin letters, mixed with English words (reply the same way)`
      : `${name} written in Latin letters (reply in ${name} using Latin letters, not the native script)`;
  }
  return `${name} in its own script`;
}
