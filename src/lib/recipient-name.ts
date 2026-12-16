/**
 * Cash In recipient name handling.
 *
 * The recipient name is captured for Cash In only. It is stored exactly as the
 * agent entered it (trimmed) so it remains available as evidence for customer
 * complaints. It is never derived from the phone number, never inferred and
 * never overwritten on an existing row.
 */

export type RecipientNameResult =
  | { ok: true; name: string }
  | { ok: false; error: string };

export const RECIPIENT_NAME_MAX_LENGTH = 120;

// Letters (any script, including marks used in Ghanaian languages), spaces,
// hyphen, apostrophe, dot, comma, slash and brackets. No digits or symbols.
const RECIPIENT_NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}'’.\-(),/ ]*$/u;

export function normalizeRecipientName(input: unknown): RecipientNameResult {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) {
    return { ok: false, error: "Enter the recipient's name for this Cash In." };
  }
  if (raw.length > RECIPIENT_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `The recipient name must be ${RECIPIENT_NAME_MAX_LENGTH} characters or fewer.`,
    };
  }
  // Collapse repeated spaces only; spelling and order stay exactly as typed.
  const name = raw.replace(/\s+/g, " ");
  if (name.replace(/[^\p{L}\p{M}]/gu, "").length < 2) {
    return {
      ok: false,
      error: "Enter the recipient's full name as it should appear on the record.",
    };
  }
  if (!RECIPIENT_NAME_PATTERN.test(name)) {
    return {
      ok: false,
      error:
        "Use letters, spaces, hyphens or apostrophes for the recipient name. Do not include numbers or symbols.",
    };
  }
  return { ok: true, name };
}

/** True when a transaction type requires a recipient name. */
export function requiresRecipientName(type: string): boolean {
  return type === "cash_in";
}
