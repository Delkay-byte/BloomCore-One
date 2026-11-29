/**
 * Platform Super Admin password-recovery tokens.
 *
 * The raw token exists only in the recovery email. Only a SHA-256 hash is
 * stored, bound to one administrator, and consumed atomically. This module is
 * dependency-free so actions and tests share exactly one token format.
 */

import { createHash, randomBytes } from "crypto";

export const PLATFORM_RECOVERY_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * Minimum wall-clock duration for a recovery request. The response body is
 * identical for every address; equalising the duration removes the remaining
 * account-existence signal that a fast "no such account" path would create.
 */
export const PLATFORM_RECOVERY_MIN_RESPONSE_MS = 650;

export const PLATFORM_RECOVERY_GENERIC_MESSAGE =
  "If an eligible platform administrator account matches that email address, password recovery instructions will be sent.";

export const PLATFORM_RECOVERY_INVALID_LINK_MESSAGE =
  "This recovery link is invalid, expired or already used. Request a new link.";

export function normalizeRecoveryEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 32 random bytes (256 bits) of entropy, URL-safe for the email link. */
export function generatePlatformRecoveryToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashPlatformRecoveryToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export async function ensureMinimumResponseTime(
  startedAt: number,
  minimumMs: number = PLATFORM_RECOVERY_MIN_RESPONSE_MS
): Promise<void> {
  const remaining = minimumMs - (Date.now() - startedAt);
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
}

/** Prisma P2021: the recovery table is not present (migration not applied). */
export function isMissingRecoveryTable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2021"
  );
}
