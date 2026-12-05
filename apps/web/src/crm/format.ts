import {
  type CalendarDate,
  formatCalendarDate,
  formatDateTime,
  formatIndianWords,
  formatMoney,
  formatNumber,
  hundredthsToSqft,
  hundredthsToSqm,
  isCalendarDate,
  money,
  parseRupees,
} from "@eigen/shared";
import { useTranslation } from "react-i18next";
import { currentLocale } from "../i18n/index.ts";
import { useDynamicT } from "../lib/forms.ts";

/** Formatting helpers in the person's language (amounts arrive as paise strings). */
export function useFmt() {
  const { t } = useTranslation();
  const locale = currentLocale();
  return {
    money: (minor: string | null | undefined) =>
      minor === null || minor === undefined ? "—" : formatMoney(money(minor), { locale }),
    /** Short Indian wording: ₹12.5 lakh. */
    words: (minor: string | null | undefined) =>
      minor === null || minor === undefined ? "—" : formatIndianWords(money(minor), { locale }),
    area: (hundredths: number | null | undefined) =>
      hundredths === null || hundredths === undefined
        ? "—"
        : t("crm.common.area", {
            sqft: formatNumber(hundredthsToSqft(hundredths), locale),
            sqm: formatNumber(hundredthsToSqm(hundredths), locale),
          }),
    date: (value: string | null | undefined) =>
      value && isCalendarDate(value) ? formatCalendarDate(value as CalendarDate, locale) : "—",
    dateTime: (value: string | null | undefined) =>
      value ? formatDateTime(value, { locale }) : "—",
    number: (n: number) => formatNumber(n, locale),
  };
}

/** Translates one value of a fixed list, e.g. enumT("unitStatus", "AVAILABLE"). */
export function useEnumT() {
  const dt = useDynamicT();
  return (group: string, value: string | null | undefined) =>
    value ? dt(`crm.enums.${group}.${value}`, value) : "—";
}

/** Options for a <Select> from a fixed list. */
export function useEnumOptions() {
  const enumT = useEnumT();
  return (group: string, values: readonly string[], withEmpty?: string) => [
    ...(withEmpty !== undefined ? [{ value: "", label: withEmpty }] : []),
    ...values.map((v) => ({ value: v, label: enumT(group, v) })),
  ];
}

/** A pipeline stage's name: the company's own name in this language, else the built-in one. */
export function useStageName() {
  const enumT = useEnumT();
  const locale = currentLocale();
  return (stage: { key: string | null; name: Partial<Record<string, string>> }) =>
    stage.name[locale] || (stage.key ? enumT("stage", stage.key) : "") || stage.name.en || "—";
}

/** "12,50,000" (rupees typed by a person) → "125000000" paise, or null if empty/invalid. */
export function rupeesToPaise(input: string): string | null {
  if (!input.trim()) return null;
  try {
    const m = parseRupees(input);
    return m.amountMinor < 0n ? null : m.amountMinor.toString();
  } catch {
    return null;
  }
}

/** Paise string → rupees text for an input box ("125000000" → "1250000"). */
export function paiseToRupees(minor: string | null | undefined): string {
  if (!minor) return "";
  const v = BigInt(minor);
  const paise = v % 100n;
  return paise === 0n ? (v / 100n).toString() : `${v / 100n}.${paise.toString().padStart(2, "0")}`;
}

/** "1234.5" sq ft → hundredths, or null. */
export function sqftToHundredthsOrNull(input: string): number | null {
  const n = Number(input.replace(/,/g, ""));
  if (!input.trim() || !Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

/** A datetime-local input value ("2026-12-04T10:30", India time) → ISO with offset. */
export function localInputToIso(value: string): string {
  return `${value}:00+05:30`;
}

/** ISO time → a datetime-local value in India time. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return d.toISOString().slice(0, 16);
}
