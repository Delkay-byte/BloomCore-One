import { randomInt } from "node:crypto";

/**
 * Server-generated location codes.
 *
 * A location code is an operational identifier an agent reads out to a
 * colleague or writes on a receipt, so it has to be short, unambiguous and
 * stable. Codes are `LOC-` followed by six characters drawn from an alphabet
 * with `0`, `O`, `1` and `I` removed: those four characters are the ones people
 * misread when reading aloud or copying by hand.
 *
 * Allocation is counter-free. A per-tenant counter would have to be locked on
 * two database engines and would still race under concurrent creates; instead
 * the `@@unique([tenantId, code])` constraint is the authority and a collision
 * is retried with a fresh candidate. Nothing is reserved before the location
 * row is written, so a failed create cannot leave an orphaned code behind.
 *
 * The code is never accepted from a client. `createLocation` ignores any code a
 * browser posts and `updateLocation` refuses to change one: an administrator
 * cannot choose, guess or overwrite another tenant's code.
 */

export const LOCATION_CODE_PREFIX = "LOC";
/** Unambiguous alphabet: no 0, O, 1 or I. */
export const LOCATION_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const LOCATION_CODE_SEGMENT_LENGTH = 6;
const DEFAULT_ATTEMPTS = 12;

export const LOCATION_CODE_PATTERN = /^LOC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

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
 * Allocate a code that is not already used in the tenant.
 *
 * The callback is a read-only pre-check that keeps the common case a single
 * round trip. It is not the guarantee: a concurrent insert is caught by the
 * unique constraint and the caller retries with a fresh candidate.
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

/** True when a value is a well-formed code in the current convention. */
export function isLocationCode(value: string): boolean {
  return LOCATION_CODE_PATTERN.test(value);
}

/** True when the failure is a unique-constraint violation (Prisma P2002). */
export function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "P2002");
}

/**
 * True when the violation is specifically the tenant+code constraint, so a
 * collision on an unrelated unique index is not silently retried.
 */
export function isLocationCodeConflict(error: unknown): boolean {
  if (!isUniqueConstraintError(error)) return false;
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  if (!target) return true;
  const fields = Array.isArray(target) ? target.map(String) : [String(target)];
  return fields.some((field) => field === "code") || fields.includes("tenantId_code");
}
