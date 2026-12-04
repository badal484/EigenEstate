import { randomInt } from "node:crypto";
import { hashToken } from "@eigen/shared/node";

/** Letters and digits that cannot be confused when typed (no 0/O, 1/I/L). */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const RECOVERY_CODE_COUNT = 10;

/** Ten one-time codes like "K7M2-9QXA-P4TB" (60 bits each). Shown once; only hashes are stored. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    let raw = "";
    for (let i = 0; i < 12; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
}

/** Normalises what a person typed (case, spaces, dashes) before hashing. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function hashRecoveryCode(input: string): string {
  return hashToken(`recovery:${normalizeRecoveryCode(input)}`);
}

export function looksLikeRecoveryCode(input: string): boolean {
  return normalizeRecoveryCode(input).length === 12;
}
