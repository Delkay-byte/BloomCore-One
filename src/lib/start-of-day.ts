/**
 * Start Business Day — shared rules for opening physical cash and e-cash.
 *
 * The previous close is a suggestion, never an automatic truth. The agent
 * confirms the actual opening position. Every non-zero difference in either
 * pocket (physical cash or e-cash) requires a reason. The reason is recorded with
 * the previous amount, actual amount, difference, agent, business date and
 * timestamp. There is no tolerance band for Start-of-Day.
 *
 * A previous day's submitted report is never adjusted to make today's opening
 * match.
 */

export const OPENING_REASON_OPTIONS = [
  {
    code: "removed_for_business",
    label: "Cash or e-cash was removed for business purposes",
  },
  {
    code: "funds_added_before_opening",
    label: "Additional funds were added before opening",
  },
  {
    code: "previous_discrepancy_resolved",
    label: "A previous day's discrepancy was resolved",
  },
  { code: "other", label: "Other reason" },
] as const;

export type OpeningReasonCode = (typeof OPENING_REASON_OPTIONS)[number]["code"];

const VALID_CODES = new Set<string>(OPENING_REASON_OPTIONS.map((option) => option.code));

export function reasonLabel(code: string): string {
  return OPENING_REASON_OPTIONS.find((option) => option.code === code)?.label ?? code;
}

export function isMaterialOpeningDifference(actual: number, previous: number | null): boolean {
  if (previous === null) return false;
  // Compare in pesewas so any real non-zero difference needs a reason and
  // floating-point noise does not create a false discrepancy.
  return Math.round(actual * 100) !== Math.round(previous * 100);
}

export interface OpeningReasonCheck {
  ok: boolean;
  text: string | null;
  error?: string;
}

/**
 * Validate one pocket's reason. Returns the stored explanation text.
 * `other` needs a short free-text explanation of at least 10 characters.
 */
export function resolveOpeningReason(input: {
  code?: string | null;
  other?: string | null;
  material: boolean;
  pocketLabel: string;
}): OpeningReasonCheck {
  if (!input.material) {
    return { ok: true, text: null };
  }
  const code = (input.code ?? "").trim();
  if (!VALID_CODES.has(code)) {
    return {
      ok: false,
      text: null,
      error: `Choose why today's opening ${input.pocketLabel} is different from yesterday's closing amount.`,
    };
  }
  const label = reasonLabel(code);
  if (code !== "other") {
    return { ok: true, text: label };
  }
  const other = (input.other ?? "").trim();
  if (other.length < 10) {
    return {
      ok: false,
      text: null,
      error: `Explain the reason for the ${input.pocketLabel} opening difference (at least 10 characters).`,
    };
  }
  if (other.length > 400) {
    return {
      ok: false,
      text: null,
      error: "The opening difference explanation must be 400 characters or fewer.",
    };
  }
  return { ok: true, text: `Other: ${other}` };
}

/** Combine the per-pocket explanations for the existing opening explanation field. */
export function combineOpeningReasons(
  cash: string | null,
  eCash: string | null
): string | null {
  const parts: string[] = [];
  if (cash) parts.push(`Physical cash: ${cash}`);
  if (eCash) parts.push(`E-cash: ${eCash}`);
  if (parts.length === 0) return null;
  return parts.join(". ").slice(0, 500);
}
