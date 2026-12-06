/** Readable service request references: "<PREFIX>-SR-<5 digits>", e.g. ASH-SR-00123. */
export function formatServiceReference(prefix: string, number: number): string {
  if (!/^[A-Z]{1,3}$/.test(prefix))
    throw new Error("reference prefix must be 1 to 3 capital letters");
  if (!Number.isInteger(number) || number < 1) throw new Error("reference number must be positive");
  return `${prefix}-SR-${String(number).padStart(5, "0")}`;
}

export const SERVICE_REFERENCE_PATTERN = /\b([A-Z]{1,3}-SR-\d{5,})\b/;

/** Finds a reference in free text (case-insensitive), e.g. "status of ash-sr-00123?". */
export function findServiceReference(text: string): string | null {
  const m = text.toUpperCase().match(SERVICE_REFERENCE_PATTERN);
  return m ? m[1]! : null;
}
