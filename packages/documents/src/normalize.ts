import {
  type FieldDefinition,
  formatMoney,
  money,
  parseAmount,
  parseIndianDate,
  parsePercentBps,
  type PlanRowValue,
  standardDigits,
} from "@eigen/shared";
import type { RawField } from "./model.ts";

/**
 * Turns a quoted raw value into a typed value (Prompt 8). Dates become "YYYY-MM-DD" (day
 * first, ambiguous ones flagged), amounts paise strings (figures checked against words),
 * relative dates {trigger, offsetDays} (never guessed), plan rows a share or amount plus a due
 * date or trigger. Anything that cannot be read stays as text with a flag for a person.
 */

export interface NormalizedField {
  key: string;
  valueType: string;
  value: unknown;
  displayValue: string;
  quote: string;
  page: number;
  confidence: number;
  flags: string[];
}

const TRIGGERS: Array<[RegExp, string]> = [
  [/agreement|execution|करार|अनुबंध/i, "AGREEMENT_EXECUTION"],
  [/booking|application|बुकिंग/i, "BOOKING"],
  [/possession|कब्ज|ताबा/i, "POSSESSION"],
  [/occupancy|\boc\b/i, "OCCUPANCY_CERTIFICATE"],
  [/registration|पंजीकरण|नोंदणी/i, "REGISTRATION"],
  [/slab|plinth|stage|floor|completion|चरण|स्लॅब|स्लैब/i, "CONSTRUCTION_STAGE"],
  [/demand|मांग|मागणी/i, "DEMAND_LETTER"],
  [/disbursement/i, "LOAN_DISBURSEMENT"],
];

/** "within 30 days of possession" -> {trigger: POSSESSION, offsetDays: 30}; null if no trigger. */
export function parseRelative(text: string): { trigger: string; offsetDays: number } | null {
  const s = standardDigits(text);
  const trigger = TRIGGERS.find(([re]) => re.test(s))?.[1];
  if (!trigger) return null;
  const days = /(\d{1,3})\s*(days?|दिन|दिवस)/i.exec(s);
  const months = /(\d{1,2})\s*(months?|महीने|महिने)/i.exec(s);
  const offsetDays = days ? Number(days[1]) : months ? Number(months[1]) * 30 : 0;
  return { trigger, offsetDays };
}

export function parsePlanRow(text: string): PlanRowValue {
  const percentBps = parsePercentBps(text);
  const amount = percentBps === null ? parseAmount(text) : null;
  const date = parseIndianDate(text);
  const relative = date ? null : parseRelative(text);
  return {
    label: text.slice(0, 120),
    percentBps,
    amountMinor: amount ? amount.paise.toString() : null,
    dueDate: date?.date ?? null,
    relative,
  };
}

function inr(paise: bigint): string {
  return formatMoney(money(paise, "INR"), { locale: "en" });
}

export function normalizeField(def: FieldDefinition, raw: RawField): NormalizedField {
  const base = { key: raw.key, quote: raw.quote, page: raw.page, confidence: raw.confidence };
  const flags: string[] = [];
  if (raw.confidence < 60) flags.push("LOW_CONFIDENCE");
  switch (def.type) {
    case "DATE": {
      const d = parseIndianDate(raw.value) ?? parseIndianDate(raw.quote);
      if (d) {
        if (d.ambiguous) flags.push("AMBIGUOUS_DATE");
        return { ...base, valueType: "DATE", value: d.date, displayValue: d.date, flags };
      }
      const rel = parseRelative(raw.value);
      if (rel) {
        return {
          ...base,
          valueType: "RELATIVE_DATE",
          value: rel,
          displayValue: raw.value.slice(0, 200),
          flags: [...flags, "RELATIVE_DATE"],
        };
      }
      return {
        ...base,
        valueType: "TEXT",
        value: raw.value,
        displayValue: raw.value,
        flags: [...flags, "UNREADABLE_DATE"],
      };
    }
    case "MONEY": {
      const a = parseAmount(raw.value) ?? parseAmount(raw.quote);
      if (a) {
        if (a.wordsMismatch) flags.push("WORDS_MISMATCH");
        return {
          ...base,
          valueType: "MONEY",
          value: a.paise.toString(),
          displayValue: inr(a.paise),
          flags,
        };
      }
      return {
        ...base,
        valueType: "TEXT",
        value: raw.value,
        displayValue: raw.value,
        flags: [...flags, "UNREADABLE_AMOUNT"],
      };
    }
    case "PERCENT": {
      const bps = parsePercentBps(raw.value) ?? parsePercentBps(raw.quote);
      if (bps !== null)
        return { ...base, valueType: "PERCENT", value: bps, displayValue: `${bps / 100}%`, flags };
      return {
        ...base,
        valueType: "TEXT",
        value: raw.value,
        displayValue: raw.value,
        flags: [...flags, "UNREADABLE_PERCENT"],
      };
    }
    case "MONTHS":
    case "DAYS": {
      const s = standardDigits(raw.value);
      const n = /(\d{1,4})/.exec(s);
      const words: Record<string, number> = {
        one: 1,
        two: 2,
        three: 3,
        four: 4,
        six: 6,
        twelve: 12,
        eleven: 11,
      };
      const w = /\b(one|two|three|four|six|eleven|twelve)\b/i.exec(s)?.[1]?.toLowerCase();
      const value = n ? Number(n[1]) : w ? words[w] : null;
      if (value === null || value === undefined)
        return {
          ...base,
          valueType: "TEXT",
          value: raw.value,
          displayValue: raw.value,
          flags: [...flags, "UNREADABLE_NUMBER"],
        };
      return { ...base, valueType: def.type, value, displayValue: String(value), flags };
    }
    case "AREA": {
      const m =
        /(\d[\d,]*(?:\.\d+)?)\s*(sq\.?\s*ft|square feet|sq\.?\s*m|square met|वर्ग फुट|चौरस फूट)/i.exec(
          standardDigits(raw.value),
        );
      if (m) {
        const unit = /m|met/i.test(m[2]!) && !/ft|feet|फुट|फूट/i.test(m[2]!) ? "SQM" : "SQFT";
        const n = m[1]!.replace(/,/g, "");
        return {
          ...base,
          valueType: "AREA",
          value: { amount: n, unit },
          displayValue: `${n} ${unit === "SQM" ? "sq m" : "sq ft"}`,
          flags,
        };
      }
      return { ...base, valueType: "TEXT", value: raw.value, displayValue: raw.value, flags };
    }
    case "PLAN_ROW": {
      const row = parsePlanRow(raw.value);
      if (row.percentBps === null && row.amountMinor === null) flags.push("UNREADABLE_SHARE");
      if (row.relative) flags.push("RELATIVE_DATE");
      const when =
        row.dueDate ?? (row.relative ? `${row.relative.trigger}+${row.relative.offsetDays}d` : "?");
      const share =
        row.percentBps !== null
          ? `${row.percentBps / 100}%`
          : row.amountMinor
            ? inr(BigInt(row.amountMinor))
            : "?";
      return {
        ...base,
        valueType: "PLAN_ROW",
        value: row,
        displayValue: `${share} · ${when}`,
        flags,
      };
    }
    case "CLAUSE":
      return {
        ...base,
        valueType: "CLAUSE",
        value: raw.quote,
        displayValue: raw.quote.slice(0, 300),
        flags,
      };
    default:
      return {
        ...base,
        valueType: def.type,
        value: raw.value,
        displayValue: raw.value.slice(0, 300),
        flags,
      };
  }
}

/** Cross-field checks: plan shares must add up to 100%; one-value fields must agree. */
export function crossCheck(fields: NormalizedField[], defs: FieldDefinition[]): NormalizedField[] {
  const plan = fields.filter((f) => f.valueType === "PLAN_ROW");
  if (plan.length) {
    const shares = plan.map((f) => (f.value as PlanRowValue).percentBps);
    if (shares.every((s) => s !== null)) {
      const total = shares.reduce<number>((a, s) => a + (s ?? 0), 0);
      if (total !== 10_000) for (const f of plan) f.flags.push("PLAN_NOT_100");
    }
  }
  for (const def of defs.filter((d) => !d.many)) {
    const same = fields.filter((f) => f.key === def.key);
    const distinct = new Set(same.map((f) => JSON.stringify(f.value)));
    if (distinct.size > 1) for (const f of same) f.flags.push("CONFLICT");
  }
  return fields;
}
