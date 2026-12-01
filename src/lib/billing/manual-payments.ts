/**
 * Manual (offline) subscription payments.
 *
 * Some businesses pay the platform owner outside the payment provider: cash,
 * a direct bank transfer, or an arrangement whose details were never sent back
 * through a checkout. Those payments are real, but they are not provider
 * receipts. This module keeps the difference explicit and structural:
 *
 *  - an unknown historical payment date is stored as unknown, never invented;
 *  - an unavailable external reference is stored as unavailable, never invented;
 *  - the row keeps the actual operator-recording timestamp (recordedAt);
 *  - the activated period starts at activation, not at a guessed payment date.
 *
 * The rules here are pure: the server action performs the database work.
 */

export const MANUAL_PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "mobile_money", label: "Mobile money (paid offline)" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
] as const;

export const CONFIRMATION_BASES = [
  { value: "owner_attested", label: "Platform-owner attestation" },
  { value: "independently_verified", label: "Independently verified" },
] as const;

export type ManualPaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number]["value"];
export type ConfirmationBasis = (typeof CONFIRMATION_BASES)[number]["value"];

export const MANUAL_PAYMENT_MIN_REASON = 10;
export const OVERRIDE_MIN_REASON = 10;
export const OVERRIDE_MAX_GRANTED = 50;

export type ManualPaymentInputError =
  | "tenant_required"
  | "plan_required"
  | "method_invalid"
  | "payment_date_in_future"
  | "confirmation_basis_invalid"
  | "reason_required"
  | "confirmation_mismatch"
  | "reference_too_long"
  | "evidence_too_long"
  | "note_too_long"
  | "override_reason_required"
  | "override_limit_invalid";

export interface NormalizedManualPaymentInput {
  tenantId: string;
  tenantCode: string;
  planCode: string;
  method: ManualPaymentMethod | null;
  /** Null means the historical payment date could not be established. */
  paidAt: Date | null;
  paymentDateUnknown: boolean;
  reference: string | null;
  referenceUnavailable: boolean;
  evidence: string | null;
  note: string | null;
  confirmationBasis: ConfirmationBasis;
  reason: string;
}

export interface NormalizeResult {
  ok: boolean;
  error?: ManualPaymentInputError;
  value?: NormalizedManualPaymentInput;
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

/**
 * Add one billing interval in UTC calendar terms.
 *
 * A one-year term is one calendar year, clamped to the last day of a shorter
 * month (29 February + 1 year = 28 February). It is never 365 days, so an
 * annual period cannot drift by a day across a leap year.
 */
export function addBillingInterval(start: Date, interval: string): Date {
  const end = new Date(start.getTime());
  if (interval === "year") {
    const year = end.getUTCFullYear() + 1;
    const month = end.getUTCMonth();
    const day = Math.min(end.getUTCDate(), daysInMonth(year, month));
    end.setUTCFullYear(year, month, day);
    return end;
  }
  const month = end.getUTCMonth() + 1;
  const year = end.getUTCFullYear() + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const day = Math.min(end.getUTCDate(), daysInMonth(year, targetMonth));
  end.setUTCFullYear(year, targetMonth, day);
  return end;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

export function normalizeManualPaymentInput(
  raw: {
    tenantId?: unknown;
    tenantCode?: unknown;
    planCode?: unknown;
    method?: unknown;
    paymentDate?: unknown;
    paymentDateUnknown?: unknown;
    reference?: unknown;
    referenceUnavailable?: unknown;
    evidence?: unknown;
    note?: unknown;
    confirmationBasis?: unknown;
    reason?: unknown;
    typedConfirmation?: unknown;
  },
  now: Date = new Date()
): NormalizeResult {
  const tenantId = clean(raw.tenantId, 64);
  if (!tenantId) return { ok: false, error: "tenant_required" };
  const tenantCode = clean(raw.tenantCode, 64);
  if (!tenantCode) return { ok: false, error: "tenant_required" };
  const planCode = clean(raw.planCode, 64);
  if (!planCode) return { ok: false, error: "plan_required" };

  const typed = clean(raw.typedConfirmation, 128);
  if (!typed || typed.toUpperCase() !== tenantCode.toUpperCase()) {
    return { ok: false, error: "confirmation_mismatch" };
  }

  const method =
    typeof raw.method === "string" && raw.method.trim()
      ? (MANUAL_PAYMENT_METHODS.find((entry) => entry.value === raw.method)?.value ?? null)
      : null;
  if (typeof raw.method === "string" && raw.method.trim() && !method) {
    return { ok: false, error: "method_invalid" };
  }

  const confirmationBasis =
    typeof raw.confirmationBasis === "string"
      ? CONFIRMATION_BASES.find((entry) => entry.value === raw.confirmationBasis)?.value
      : undefined;
  if (!confirmationBasis) return { ok: false, error: "confirmation_basis_invalid" };

  const reason = clean(raw.reason, 500);
  if (!reason || reason.length < MANUAL_PAYMENT_MIN_REASON) {
    return { ok: false, error: "reason_required" };
  }

  const dateUnavailable = raw.paymentDateUnknown !== false;
  let paidAt: Date | null = null;
  if (!dateUnavailable) {
    if (typeof raw.paymentDate !== "string" || !raw.paymentDate.trim()) {
      // A date was explicitly asserted but none was supplied.
      return { ok: false, error: "payment_date_in_future" };
    }
    const parsed = new Date(raw.paymentDate);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() > now.getTime()) {
      return { ok: false, error: "payment_date_in_future" };
    }
    paidAt = parsed;
  }

  const referenceUnavailable = raw.referenceUnavailable !== false;
  const reference = referenceUnavailable ? null : clean(raw.reference, 160);
  if (!referenceUnavailable && !reference) {
    return { ok: false, error: "reference_too_long" };
  }

  return {
    ok: true,
    value: {
      tenantId,
      tenantCode,
      planCode,
      method,
      paidAt,
      paymentDateUnknown: paidAt === null,
      reference,
      referenceUnavailable: reference === null,
      evidence: clean(raw.evidence, 300),
      note: clean(raw.note, 600),
      confirmationBasis,
      reason,
    },
  };
}

/**
 * When a tenant already holds a live period for the same package, a second
 * manual payment extends that period instead of starting a parallel one. The
 * new period begins exactly at the old period's end; no day is granted twice
 * and no day is lost.
 */
export function periodStartFor(
  now: Date,
  live: { planCode: string; periodEnd: Date | null } | null,
  planCode: string
): Date {
  if (live && live.planCode === planCode && live.periodEnd && live.periodEnd.getTime() > now.getTime()) {
    return new Date(live.periodEnd.getTime());
  }
  return new Date(now.getTime());
}

/** The deterministic replay guard for one manual-payment submission. */
export function manualPaymentIdempotencyKey(input: {
  tenantId: string;
  planCode: string;
  billingTerm: string;
  periodStart: Date;
  requestId: string;
}): string {
  return [
    "manual",
    input.tenantId,
    input.planCode,
    input.billingTerm,
    input.periodStart.toISOString(),
    input.requestId,
  ].join(":");
}

export function manualPaymentMethodLabel(method: string | null): string {
  if (!method) return "Method not recorded";
  return MANUAL_PAYMENT_METHODS.find((entry) => entry.value === method)?.label ?? method;
}

export function confirmationBasisLabel(basis: string | null): string {
  if (!basis) return "Not recorded";
  return CONFIRMATION_BASES.find((entry) => entry.value === basis)?.label ?? basis;
}
