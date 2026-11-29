import { randomInt } from "node:crypto";

/**
 * Server-generated location codes.
 *
 * Codes are human-readable, use an unambiguous alphabet (no 0/O/1/I), and are
 * allocated without a counter. A counter would have to be locked per tenant on
 * two database engines; instead the unique (tenantId, code) constraint is the
 * authority and a collision is retried. No code is reserved before the location
 * row is created, so a failed create cannot leave an orphaned code behind.
 */

export const LOCATION_CODE_PREFIX = "LOC";
export const LOCATION_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOCATION_CODE_SEGMENT_LENGTH = 6;
const DEFAULT_ATTEMPTS = 12;

export function locationCodeCandidate(
  nextIndex: (maxExclusive: number) => number = (maxExclusive) => randomInt(maxExclusive)
): string {
  let suffix = "";
  for (let i = 0; i < LOCATION_CODE_SEGMENT_LENGTH; i++) {
    suffix += LOCATION_CODE_ALPHABET[nextIndex(LOCATION_CODE_ALPHABET.length)];
  }
  return `${LOCATION_CODE_PREFIX}-${suffix}`;
}

/**
 * Allocate a code that is not already used in the tenant. The callback is a
 * read-only pre-check; the database constraint still catches a concurrent
 * insert, and the caller retries that insert with a fresh candidate.
 */
export async function generateUniqueLocationCode(
  isTaken: (code: string) => Promise<boolean>,
  options: {
    candidate?: () => string;
    attempts?: number;
  } = {}
): Promise<string> {
  const candidate = options.candidate ?? (() => locationCodeCandidate());
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  for (let i = 0; i < attempts; i++) {
    const code = candidate();
    if (!(await isTaken(code))) return code;
  }
  throw new Error("Unable to allocate a unique location code. Please try again.");
}

export function isLocationCode(value: string): boolean {
  return /^LOC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/.test(value);
}

export function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "P2002");
}
