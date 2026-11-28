/**
 * Client-side Turnstile policy shared by the widget and its unit tests.
 *
 * Cloudflare documents each widget error code with a retry recommendation.
 * The "300*"/"600*" families are generic challenge failures and the
 * 110600/110620/200500 codes are timeouts or iframe load failures: all of them
 * are retryable, and Cloudflare explicitly asks the page to retry them.
 * Configuration codes (invalid sitekey,unauthorised domain,disabled sitekey,
 * clock/cache problems) can never be fixed by retrying the same browser, so
 * they surface a final error with a manual retry instead of a silent loop.
 */

/** Delays between automatic retries, in milliseconds. */
export const TURNSTILE_RETRY_DELAYS_MS = [400, 1200, 3000] as const;

/**
 * Cloudflare hands the raw code to the error callback. It is numeric but the
 * library sometimes passes it as a string, so normalise both shapes and keep
 * only the documented digits.
 */
export function normalizeTurnstileErrorCode(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }
  if (typeof value !== "string") return null;
  const digits = value.trim().match(/\d{4,}/);
  return digits ? digits[0] : null;
}

const RETRYABLE_CODES = new Set(["110600", "110620", "200500"]);

export function isRetryableTurnstileError(code: string | null): boolean {
  if (!code) return false;
  if (RETRYABLE_CODES.has(code)) return true;
  return code.startsWith("300") || code.startsWith("600");
}

export function retryDelayForAttempt(attempt: number): number | null {
  const delay = TURNSTILE_RETRY_DELAYS_MS[attempt];
  return delay === undefined ? null : delay;
}
