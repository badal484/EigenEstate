import { asciiDigits } from "./digits.ts";

/**
 * Grounding check (in code, not only in the prompt). Before a reply is sent, every number,
 * amount, area, percentage, date, time and RERA-like number in it must appear in this turn's
 * facts: tool results, knowledge passages, the customer's own message and a few company
 * settings. Formatting differences are allowed: "₹1.25 crore" matches 12500000 rupees (or
 * 1250000000 paise in a field ending in "Minor"), "85 lakh" matches "₹85,00,000", "1,250 sq ft"
 * matches 125000 hundredths, "Dec 2027" matches "2027-12-31". A rounded amount matches when the
 * fact lies within the rounding of what was written ("₹1.25 crore" covers ₹1,24,50,000 to
 * ₹1,25,50,000).
 */

export type FactKind =
  | "MONEY"
  | "AREA"
  | "PERCENT"
  | "DATE"
  | "MONTH"
  | "DAY_MONTH"
  | "YEAR"
  | "TIME"
  | "CODE"
  | "NUMBER"
  /** Not a fact: something a reply must never say (see forbiddenInReply). */
  | "CLAIM";

export interface Mention {
  kind: FactKind;
  /** Original text in the reply. */
  text: string;
  /** Numeric value (rupees, sq ft, percent, or the plain number). */
  value?: number;
  /** Half of the smallest unit written: the allowed difference. */
  tolerance?: number;
  /** "2027-12-31", "2027-12", "12-31", "2027", "11:00", or a normalised code. */
  key?: string;
}

export interface FactSet {
  numbers: number[];
  money: number[];
  areas: number[];
  percents: number[];
  dates: Set<string>;
  months: Set<string>;
  dayMonths: Set<string>;
  years: Set<string>;
  times: Set<string>;
  codes: Set<string>;
  text: string;
}

export interface GroundingReport {
  ok: boolean;
  checked: number;
  misses: Array<{ kind: FactKind; text: string }>;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  जनवरी: 1,
  फरवरी: 2,
  फ़रवरी: 2,
  मार्च: 3,
  अप्रैल: 4,
  मई: 5,
  जून: 6,
  जुलाई: 7,
  अगस्त: 8,
  सितंबर: 9,
  सितम्बर: 9,
  अक्टूबर: 10,
  अक्तूबर: 10,
  नवंबर: 11,
  नवम्बर: 11,
  दिसंबर: 12,
  दिसम्बर: 12,
  जानेवारी: 1,
  फेब्रुवारी: 2,
  एप्रिल: 4,
  ऑगस्ट: 8,
  सप्टेंबर: 9,
  ऑक्टोबर: 10,
  नोव्हेंबर: 11,
  डिसेंबर: 12,
};
const MONTH_RE = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");

const CRORE = String.raw`(?:crores?|cr\.?|करोड़|करोड|कोटी|கோடி)`;
const LAKH = String.raw`(?:lakhs?|lacs?|lac|l(?![a-z])|लाख|लाखों|லட்சம்)`;
const THOUSAND = String.raw`(?:thousand|k(?![a-z])|हज़ार|हजार)`;
const CURRENCY = String.raw`(?:₹|rs\.?|inr|rupees?|रुपये|रुपए|रु\.?)`;
const AREA = String.raw`(?:sq\.?\s?ft\.?|sqft|square\s+feet|sq\.?\s?feet|वर्ग\s?फुट|वर्ग\s?फीट|चौरस\s?फूट)`;
const PERCENT = String.raw`(?:%|percent|per\s?cent|प्रतिशत|टक्के)`;
const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;

const pad = (n: number) => String(n).padStart(2, "0");
const parseNum = (s: string) => Number(s.replace(/,/g, ""));
/** Half of the last written digit: "1.25" → 0.005; "1250" → 0.5. */
const halfStep = (s: string) => {
  const dot = s.indexOf(".");
  return dot < 0 ? 0.5 : 0.5 * 10 ** -(s.length - dot - 1);
};

/** Finds every checkable mention in a text. */
export function extractMentions(raw: string): Mention[] {
  const text = asciiDigits(raw);
  const mentions: Mention[] = [];
  const taken: Array<[number, number]> = [];
  const free = (start: number, end: number) => !taken.some(([a, b]) => start < b && end > a);
  const take = (re: RegExp, fn: (m: RegExpExecArray) => Mention | Mention[] | null) => {
    for (const m of text.matchAll(re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (!free(start, end)) continue;
      const out = fn(m as RegExpExecArray);
      if (!out) continue;
      taken.push([start, end]);
      mentions.push(...(Array.isArray(out) ? out : [out]));
    }
  };

  // RERA-like registration numbers: letters and digits with slashes or 8+ characters mixing both.
  take(
    /\b(?=[A-Z0-9/-]*[A-Z])(?=[A-Z0-9/-]*\d)[A-Z][A-Z0-9]*(?:[/-][A-Z0-9]+){2,}\b|\b[A-Z]{1,4}\d{8,}\b/g,
    (m) => ({
      kind: "CODE",
      text: m[0],
      key: m[0].toUpperCase().replace(/\s/g, ""),
    }),
  );
  // Dates: 2027-12-31, 31/12/2027, 31-12-2027.
  take(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => ({
    kind: "DATE",
    text: m[0],
    key: `${m[1]}-${m[2]}-${m[3]}`,
  }));
  take(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g, (m) => ({
    kind: "DATE",
    text: m[0],
    key: `${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`,
  }));
  // 31 December 2027 / 31 Dec / December 31, 2027 / December 2027.
  take(
    new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_RE})\.?,?(?:\s+(\d{4}))?`, "giu"),
    (m) => {
      const mo = MONTHS[m[2]!.toLowerCase()]!;
      return m[3]
        ? { kind: "DATE", text: m[0], key: `${m[3]}-${pad(mo)}-${pad(Number(m[1]))}` }
        : { kind: "DAY_MONTH", text: m[0], key: `${pad(mo)}-${pad(Number(m[1]))}` };
    },
  );
  take(
    new RegExp(String.raw`(?<![\p{L}])(${MONTH_RE})\.?\s+(\d{1,2}),?\s+(\d{4})\b`, "giu"),
    (m) => ({
      kind: "DATE",
      text: m[0],
      key: `${m[3]}-${pad(MONTHS[m[1]!.toLowerCase()]!)}-${pad(Number(m[2]))}`,
    }),
  );
  take(new RegExp(String.raw`(?<![\p{L}])(${MONTH_RE})\.?,?\s+(\d{4})\b`, "giu"), (m) => ({
    kind: "MONTH",
    text: m[0],
    key: `${m[2]}-${pad(MONTHS[m[1]!.toLowerCase()]!)}`,
  }));
  // Times: 11:00, 4:30 pm, 11 am.
  take(/\b(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?/gi, (m) => {
    let h = Number(m[1]);
    const pm = /^p/i.test(m[3] ?? "");
    if (pm && h < 12) h += 12;
    if (/^a/i.test(m[3] ?? "") && h === 12) h = 0;
    return { kind: "TIME", text: m[0], key: `${pad(h)}:${m[2]}` };
  });
  take(/\b(\d{1,2})\s*(am|pm)\b/gi, (m) => {
    let h = Number(m[1]) % 12;
    if (/pm/i.test(m[2]!)) h += 12;
    return { kind: "TIME", text: m[0], key: `${pad(h)}:00` };
  });
  // Ranges share the unit written after the second number: "70-80 lakh".
  const unitFor = (word: string | undefined): { mult: number } | null => {
    if (!word) return null;
    if (new RegExp(`^${CRORE}$`, "iu").test(word)) return { mult: 1e7 };
    if (new RegExp(`^${LAKH}$`, "iu").test(word)) return { mult: 1e5 };
    if (new RegExp(`^${THOUSAND}$`, "iu").test(word)) return { mult: 1e3 };
    return null;
  };
  // Money with a scale word (crore/lakh/thousand), with or without a currency sign.
  take(
    new RegExp(
      String.raw`(?:${CURRENCY}\s?)?(${NUM})(?:\s*(?:-|–|to|se|से)\s*(?:${CURRENCY}\s?)?(${NUM}))?\s*(${CRORE}|${LAKH}|${THOUSAND})`,
      "giu",
    ),
    (m) => {
      const unit = unitFor(m[3]);
      if (!unit) return null;
      const make = (s: string): Mention => ({
        kind: "MONEY",
        text: m[0],
        value: parseNum(s) * unit.mult,
        tolerance: halfStep(s) * unit.mult,
      });
      return m[2] ? [make(m[1]!), make(m[2])] : make(m[1]!);
    },
  );
  // Money with a currency sign: ₹12,50,000 / Rs. 85,00,000/-.
  take(new RegExp(String.raw`${CURRENCY}\s?(${NUM})(?:\s*/-)?`, "giu"), (m) => ({
    kind: "MONEY",
    text: m[0],
    value: parseNum(m[1]!),
    tolerance: Math.max(0.5, halfStep(m[1]!)),
  }));
  take(new RegExp(String.raw`(${NUM})\s*${AREA}`, "giu"), (m) => ({
    kind: "AREA",
    text: m[0],
    value: parseNum(m[1]!),
    tolerance: halfStep(m[1]!),
  }));
  take(new RegExp(String.raw`(${NUM})\s*${PERCENT}`, "giu"), (m) => ({
    kind: "PERCENT",
    text: m[0],
    value: parseNum(m[1]!),
    tolerance: halfStep(m[1]!),
  }));
  // Every other number: years, and plain numbers (small counts like "2 options" are free).
  take(new RegExp(String.raw`(?<![\w.])(${NUM})(?![\w])`, "gu"), (m) => {
    const s = m[1]!.replace(/[,.]$/, "");
    const value = parseNum(s);
    if (!Number.isFinite(value)) return null;
    if (/^(19|20)\d{2}$/.test(s)) return { kind: "YEAR", text: s, key: s };
    if (value <= 10 && !s.includes(",")) return null;
    return { kind: "NUMBER", text: s, value, tolerance: halfStep(s) };
  });
  return mentions;
}

const emptyFacts = (): FactSet => ({
  numbers: [],
  money: [],
  areas: [],
  percents: [],
  dates: new Set(),
  months: new Set(),
  dayMonths: new Set(),
  years: new Set(),
  times: new Set(),
  codes: new Set(),
  text: "",
});

function addDate(facts: FactSet, y: string, m: string, d: string) {
  facts.dates.add(`${y}-${m}-${d}`);
  facts.months.add(`${y}-${m}`);
  facts.dayMonths.add(`${m}-${d}`);
  facts.years.add(y);
}

/** India time parts of an instant. */
function istParts(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { y: g("year"), m: g("month"), d: g("day"), time: `${g("hour")}:${g("minute")}` };
}

function addText(facts: FactSet, text: string) {
  facts.text += ` ${text}`;
  for (const mention of extractMentions(text)) addMention(facts, mention);
}

function addMention(facts: FactSet, m: Mention) {
  switch (m.kind) {
    case "MONEY":
      facts.money.push(m.value!);
      break;
    case "AREA":
      facts.areas.push(m.value!);
      break;
    case "PERCENT":
      facts.percents.push(m.value!);
      break;
    case "NUMBER":
      facts.numbers.push(m.value!);
      break;
    case "DATE": {
      const [y, mo, d] = m.key!.split("-");
      addDate(facts, y!, mo!, d!);
      break;
    }
    case "MONTH":
      facts.months.add(m.key!);
      facts.years.add(m.key!.slice(0, 4));
      break;
    case "DAY_MONTH":
      facts.dayMonths.add(m.key!);
      break;
    case "YEAR":
      facts.years.add(m.key!);
      facts.numbers.push(Number(m.key));
      break;
    case "TIME":
      facts.times.add(m.key!);
      break;
    case "CODE":
      facts.codes.add(m.key!);
      break;
  }
}

function walk(facts: FactSet, key: string, value: unknown) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const v of value) walk(facts, key, v);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(facts, k, v);
    return;
  }
  const s = String(value);
  if (typeof value === "string" && /^\d+$/.test(s) && /Minor$/.test(key)) {
    facts.money.push(Number(s) / 100);
    return;
  }
  if (typeof value === "number" && /Hundredths$/.test(key)) {
    facts.areas.push(value / 100);
    return;
  }
  if (typeof value === "number" && /Bps$/.test(key)) {
    facts.percents.push(value / 100);
    return;
  }
  if (typeof value === "number" && /Rupees$/.test(key)) {
    facts.money.push(value);
    return;
  }
  if (typeof value === "number") {
    facts.numbers.push(value);
    return;
  }
  // ISO dates and instants.
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (day) {
    addDate(facts, day[1]!, day[2]!, day[3]!);
    return;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const p = istParts(s);
    if (p) {
      addDate(facts, p.y, p.m, p.d);
      facts.times.add(p.time);
    }
    return;
  }
  if (/^[A-Z0-9][A-Z0-9/-]{5,}$/i.test(s) && /\d/.test(s) && /[A-Z]/i.test(s)) {
    facts.codes.add(s.toUpperCase());
  }
  addText(facts, s);
}

export interface FactSources {
  toolResults: unknown[];
  passages: string[];
  customerText: string;
  /** Company settings the reply may mention (reply time, working hours...). */
  context: string[];
}

export function buildFacts(sources: FactSources): FactSet {
  const facts = emptyFacts();
  for (const r of sources.toolResults) walk(facts, "", r);
  for (const p of sources.passages) addText(facts, p);
  addText(facts, sources.customerText);
  for (const c of sources.context) addText(facts, c);
  return facts;
}

const near = (list: number[], value: number, tolerance: number) =>
  list.some((f) => Math.abs(f - value) <= tolerance + 1e-9);

function grounded(m: Mention, f: FactSet): boolean {
  switch (m.kind) {
    case "MONEY":
      return near(f.money, m.value!, m.tolerance!) || near(f.numbers, m.value!, m.tolerance!);
    case "AREA":
      return near(f.areas, m.value!, m.tolerance!) || near(f.numbers, m.value!, m.tolerance!);
    case "PERCENT":
      return near(f.percents, m.value!, m.tolerance!) || near(f.numbers, m.value!, m.tolerance!);
    case "NUMBER":
      return (
        near(f.numbers, m.value!, m.tolerance!) ||
        near(f.money, m.value!, m.tolerance!) ||
        near(f.areas, m.value!, m.tolerance!) ||
        near(f.percents, m.value!, m.tolerance!)
      );
    case "DATE":
      return f.dates.has(m.key!);
    case "MONTH":
      return f.months.has(m.key!);
    case "DAY_MONTH":
      return f.dayMonths.has(m.key!);
    case "YEAR":
      return f.years.has(m.key!) || f.numbers.includes(Number(m.key));
    case "TIME":
      return f.times.has(m.key!);
    case "CODE":
      return f.codes.has(m.key!) || f.text.toUpperCase().replace(/\s/g, "").includes(m.key!);
    case "CLAIM":
      return false;
  }
}

export function checkGrounding(reply: string, facts: FactSet): GroundingReport {
  const mentions = extractMentions(reply);
  const misses = mentions
    .filter((m) => !grounded(m, facts))
    .map((m) => ({ kind: m.kind, text: m.text }));
  return { ok: misses.length === 0, checked: mentions.length, misses };
}
