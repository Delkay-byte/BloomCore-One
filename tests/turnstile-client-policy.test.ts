import { describe, expect, it } from "vitest";
import {
  isRetryableTurnstileError,
  normalizeTurnstileErrorCode,
  retryDelayForAttempt,
} from "@/lib/security/turnstile-client";

describe("Turnstile widget retry policy", () => {
  it("retries the documented generic failures and timeouts", () => {
    for (const code of [
      "300010",
      "300030",
      "600010",
      "110600",
      "110620",
      "200500",
    ]) {
      expect(isRetryableTurnstileError(code)).toBe(true);
    }
  });

  it("never loops on a configuration failure the browser cannot fix", () => {
    for (const code of [
      "110100",
      "110110",
      "110200",
      "400020",
      "400021",
      "400070",
    ]) {
      expect(isRetryableTurnstileError(code)).toBe(false);
    }
    expect(isRetryableTurnstileError(null)).toBe(false);
  });

  it("normalises numeric, prefixed and padded error codes", () => {
    expect(normalizeTurnstileErrorCode(300010)).toBe("300010");
    expect(
      normalizeTurnstileErrorCode("[Cloudflare Turnstile] Error: 300010.")
    ).toBe("300010");
    expect(normalizeTurnstileErrorCode(undefined)).toBeNull();
    expect(normalizeTurnstileErrorCode("no digits")).toBeNull();
  });

  it("caps automatic retries with backoff", () => {
    expect(retryDelayForAttempt(0)).toBe(400);
    expect(retryDelayForAttempt(1)).toBe(1200);
    expect(retryDelayForAttempt(2)).toBe(3000);
    expect(retryDelayForAttempt(3)).toBeNull();
  });
});
