import { z } from "zod";
import { LOCALE_CODES } from "../locales.ts";
import {
  FINANCING,
  POSSESSION_TIMELINES,
  READINESS,
  type RequirementSource,
  UNIT_TYPES,
} from "./enums.ts";

const amount = z.string().regex(/^\d+$/, "Amount in paise as a whole number");

/** What the customer wants. Every field is optional; empty = not known yet. */
export const requirementSchema = z
  .object({
    budgetMinMinor: amount.nullish(),
    budgetMaxMinor: amount.nullish(),
    rentMinMinor: amount.nullish(),
    rentMaxMinor: amount.nullish(),
    unitTypes: z.array(z.enum(UNIT_TYPES)).max(20).nullish(),
    localities: z.array(z.string().trim().min(1).max(120)).max(30).nullish(),
    cities: z.array(z.string().trim().min(1).max(80)).max(20).nullish(),
    areaMinHundredths: z.number().int().min(0).nullish(),
    areaMaxHundredths: z.number().int().min(0).nullish(),
    possession: z.enum(POSSESSION_TIMELINES).nullish(),
    readiness: z.enum(READINESS).nullish(),
    financing: z.enum(FINANCING).nullish(),
    language: z.enum(LOCALE_CODES).nullish(),
  })
  .strict();
export type Requirement = z.infer<typeof requirementSchema>;
export type RequirementField = keyof Requirement;
export const REQUIREMENT_FIELDS = Object.keys(requirementSchema.shape) as RequirementField[];

export function isEmptyValue(v: unknown): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
  }
  return (isEmptyValue(a) && isEmptyValue(b)) || a === b;
}

export interface RequirementConflict {
  field: RequirementField;
  current: unknown;
  suggested: unknown;
}

export interface RequirementChangeResult {
  /** The requirement after the change. */
  next: Requirement;
  /** Fields whose value changed (saved as a new version when not empty). */
  changedFields: RequirementField[];
  /** Values the AI advisor suggested that disagree with what is there: a person decides. */
  conflicts: RequirementConflict[];
}

/**
 * Applies a change to a requirement.
 * - A person (USER) or an IMPORT may set, change or clear any field.
 * - The AI advisor and follow-up journeys (AUTOMATION) may only ADD: fill empty fields and
 *   add new items to lists. A value
 *   that is already there is never replaced or erased; a different value becomes a
 *   conflict for the owner to decide (sync rule 4).
 */
export function applyRequirementChange(
  current: Requirement,
  change: Requirement,
  source: RequirementSource,
): RequirementChangeResult {
  const next: Requirement = { ...current };
  const changedFields: RequirementField[] = [];
  const conflicts: RequirementConflict[] = [];
  for (const field of REQUIREMENT_FIELDS) {
    if (!(field in change)) continue;
    const proposed = change[field];
    const existing = current[field];
    if (sameValue(existing, proposed)) continue;
    if (source === "USER" || source === "IMPORT") {
      (next as Record<string, unknown>)[field] = isEmptyValue(proposed) ? null : proposed;
      changedFields.push(field);
      continue;
    }
    // AI advisor and journeys: never erase, never overwrite.
    if (isEmptyValue(proposed)) continue;
    if (isEmptyValue(existing)) {
      (next as Record<string, unknown>)[field] = proposed;
      changedFields.push(field);
      continue;
    }
    if (Array.isArray(existing) && Array.isArray(proposed)) {
      const added = proposed.filter((p) => !(existing as unknown[]).includes(p));
      if (added.length) {
        (next as Record<string, unknown>)[field] = [...existing, ...added];
        changedFields.push(field);
      }
      continue;
    }
    conflicts.push({ field, current: existing, suggested: proposed });
  }
  return { next, changedFields, conflicts };
}
