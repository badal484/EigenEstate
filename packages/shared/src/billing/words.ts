/**
 * Amount in words for tax invoices, Indian style (lakh and crore):
 * 1250000.50 rupees -> "Rupees Twelve Lakh Fifty Thousand and Fifty Paise Only".
 */
const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below100(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t} ${ONES[n % 10]}` : t;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? below100(rest) : ""].filter(Boolean).join(" ");
}

/** A whole number in Indian words (up to crores of crores). */
export function indianNumberWords(value: bigint): string {
  if (value < 0n) throw new RangeError("negative");
  if (value === 0n) return "Zero";
  const parts: string[] = [];
  const crore = value / 10_000_000n;
  let rest = Number(value % 10_000_000n);
  if (crore > 0n) parts.push(`${indianNumberWords(crore)} Crore`);
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

export function amountInWordsInr(amountMinor: bigint): string {
  if (amountMinor < 0n) throw new RangeError("negative");
  const rupees = amountMinor / 100n;
  const paise = Number(amountMinor % 100n);
  const r = `Rupees ${indianNumberWords(rupees)}`;
  return paise ? `${r} and ${below100(paise)} Paise Only` : `${r} Only`;
}
