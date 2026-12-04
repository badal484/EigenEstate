/**
 * Areas are stored as integer hundredths of a square foot (1234.56 sq ft -> 123456),
 * never as floating point numbers. Square metres are shown alongside.
 */
export const SQFT_PER_SQM = 10.763910416709722;

/** "1234.5" or 1234.5 -> 123450. Throws for negative or non-numeric input. */
export function sqftToHundredths(value: string | number): number {
  const text = String(value).trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new RangeError(`Not a valid area: "${value}"`);
  const [whole, frac = ""] = text.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function hundredthsToSqft(hundredths: number): number {
  return hundredths / 100;
}

/** Square metres, rounded to 2 decimals (for display only). */
export function hundredthsToSqm(hundredths: number): number {
  return Math.round((hundredths / 100 / SQFT_PER_SQM) * 100) / 100;
}
