/**
 * Opening-balance continuity and explanation rules.
 *
 * A day's opening balance should agree with the previous day's recorded close,
 * or the difference must be explained. The rule is a *submission* rule: an agent
 * may save an incomplete day (including an unexplained difference) as a draft,
 * because the explanation often cannot be known until the money has been
 * traced. The rule lives here once so the server action and the form cannot
 * drift apart, and so draft saving and final submission can apply it at
 * different moments on purpose.
 *
 * The closing-shortage explanation (`reconciliationNote`, closing totals) is a
 * different rule with its own field. The two are never interchangeable.
 */

export const OPENING_EXPLANATION_MIN_LENGTH = 10;
export const OPENING_EXPLANATION_MAX_LENGTH = 500;

/** Stable rule identifiers, recorded on refusal events for monitoring. */
export const DAILY_ACCOUNT_RULES = {
  OPENING_BALANCE_EXPLANATION: "opening_balance_explanation_required",
  OPENING_BALANCE_EXPLANATION_TOO_LONG: "opening_balance_explanation_too_long",
  OPENING_FLOAT_ADJUSTMENT_REASON: "opening_float_adjustment_reason_required",
  SHORTAGE_EXPLANATION: "shortage_explanation_required",
  EMPTY_ACCOUNT: "account_empty",
  SHIFT_REQUIRED: "shift_required",
  INVALID_INPUT: "invalid_input",
  DRAFT_CONFLICT: "draft_not_editable",
  ACTOR_PROOF: "actor_proof_required",
} as const;

/** True when a material difference still has no usable explanation. */
export function isOpeningExplanationMissing(
  material: boolean,
  reason: string | null | undefined
): boolean {
  if (!material) return false;
  return (reason ?? "").trim().length < OPENING_EXPLANATION_MIN_LENGTH;
}

/**
 * The refusal shown when the opening balance is still unexplained. It names the
 * field the agent has to use, so the requirement cannot be confused with the
 * closing-shortage explanation, and it says the figures are safe.
 */
export const OPENING_EXPLANATION_REFUSAL = `This opening balance differs from the previous day's close. Enter the opening balance explanation (at least ${OPENING_EXPLANATION_MIN_LENGTH} characters) in the Opening balances section before submitting. Your saved figures are unchanged.`;

/**
 * A management float adjustment is not a discrepancy and must not be explained
 * as one: the adjustment reason names what management did, and only the
 * remaining unexplained difference needs the discrepancy explanation.
 */
export const OPENING_FLOAT_ADJUSTMENT_REFUSAL = `You recorded a management float adjustment. Enter the reason for the adjustment (at least 10 characters) in the Opening balances section before submitting. This is not the shortage explanation and your saved figures are unchanged.`;
