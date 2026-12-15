/**
 * Ghanaian customer mobile number handling.
 *
 * Accepts the common ways an agent writes a number:
 *   0244123456, 244123456, +233244123456, 233244123456,
 *   and the same with spaces, dashes, dots or brackets.
 *
 * The normalized form is +233XXXXXXXXX. The original submitted text is
 * returned alongside it so the record keeps exactly what the agent typed.
 * No number is ever invented, and a phone prefix is never used to guess the
 * current network.
 */

export type PhoneNormalizeResult =
  | { ok: true; phone: string; raw: string }
  | { ok: false; error: string };

const GHANA_MOBILE_NATIONAL = /^[25]\d{8}$/;

export function normalizeGhanaPhone(input: unknown): PhoneNormalizeResult {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) {
    return { ok: false, error: "Enter the customer phone number." };
  }
  if (raw.length > 30) {
    return { ok: false, error: "The customer phone number is too long." };
  }
  if (/[^\d+()\-.\s]/.test(raw)) {
    return {
      ok: false,
      error: "Use only digits, spaces, dashes or + for the phone number.",
    };
  }
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("233")) {
    digits = digits.slice(3);
  } else if (digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (!GHANA_MOBILE_NATIONAL.test(digits)) {
    return {
      ok: false,
      error:
        "Enter a valid Ghana mobile number, for example 0244123456 or +233244123456.",
    };
  }
  return { ok: true, phone: `+233${digits}`, raw };
}

/** Format a normalized number for display: +233 24 412 3456. */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return "Not recorded";
  const match = /^\+233(\d{2})(\d{3})(\d{4})$/.exec(phone);
  if (!match) return phone;
  return `+233 ${match[1]} ${match[2]} ${match[3]}`;
}
