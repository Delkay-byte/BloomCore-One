/**
 * MoMo daily reporting — business dates, opening float adjustments and
 * late-entry reconciliation.
 *
 * Two ideas are kept strictly apart here:
 *
 *   business date  the day the agent actually traded, chosen by the agent;
 *   actual time    when the record was created, changed or submitted.
 *
 * A report entered on Tuesday for Monday keeps Monday as its business date and
 * Tuesday as its real creation/submission time. Nothing in this module ever
 * backdates a real timestamp.
 *
 * Opening float adjustments are a declaration of what management did before
 * trading started (money added or collected, per pocket). They explain an
 * opening position; they never alter the previous day's close, today's counted
 * balances, or the approved closing accountability formula:
 *
 *   expected closing = opening total + commission + debts collected
 *                      + other income - expenses
 *
 * Arithmetic runs on integer pesewas so no floating-point drift can move a
 * financial result.
 */

import { fromPesewas, toPesewas } from "./momo-reconciliation";

export const GHANA_TIME_ZONE = "Africa/Accra";

/** The business date in Ghana, independent of the server's local timezone. */
export function ghanaBusinessDate(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: GHANA_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    // en-CA formats as YYYY-MM-DD. This path only exists for a runtime without
    // full ICU data; Ghana is UTC+0 with no daylight saving, so UTC is correct.
    return now.toISOString().slice(0, 10);
  }
}

/** Parse a strict YYYY-MM-DD business date into UTC midnight, or null. */
export function parseBusinessDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function businessDateKey(value: Date | string): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/** A future business date is never a valid daily report date. */
export function isFutureBusinessDate(value: Date | string, now: Date = new Date()): boolean {
  return businessDateKey(value) > ghanaBusinessDate(now);
}

/**
 * True when the report was entered after the business date it describes.
 *
 * The creation timestamp is the evidence: a Monday report created on Tuesday is
 * a late entry even if it was submitted much later. When no creation timestamp
 * is available (an older row or a client-side preview) the business date is
 * compared with today instead.
 */
export function isLateEntry(input: {
  businessDate: Date | string;
  createdAt?: Date | string | null;
  now?: Date;
}): boolean {
  const businessDate = businessDateKey(input.businessDate);
  const today = ghanaBusinessDate(input.now ?? new Date());
  const createdAt = input.createdAt ? new Date(input.createdAt) : null;
  const enteredOn =
    createdAt && !Number.isNaN(createdAt.getTime())
      ? ghanaBusinessDate(createdAt)
      : today;
  return businessDate < enteredOn || businessDate < today;
}

/** True when the report was submitted after its business date. */
export function wasSubmittedLate(input: {
  businessDate: Date | string;
  submittedAt?: Date | string | null;
}): boolean {
  if (!input.submittedAt) return false;
  const submitted = new Date(input.submittedAt);
  if (Number.isNaN(submitted.getTime())) return false;
  return businessDateKey(input.businessDate) < ghanaBusinessDate(submitted);
}

export const OPENING_ADJUSTMENT_NOTE_MIN_LENGTH = 10;
export const OPENING_ADJUSTMENT_REFERENCE_MAX_LENGTH = 120;
export const OPENING_ADJUSTMENT_NOTE_MAX_LENGTH = 500;

export interface OpeningAdjustments {
  /** Physical cash management added before trading. */
  cashAdded: number;
  /** E-cash management added before trading. */
  floatAdded: number;
  /** Physical cash management collected or withdrew before trading. */
  cashWithdrawn: number;
  /** E-cash management collected or withdrew before trading. */
  floatWithdrawn: number;
}

export const EMPTY_OPENING_ADJUSTMENTS: OpeningAdjustments = {
  cashAdded: 0,
  floatAdded: 0,
  cashWithdrawn: 0,
  floatWithdrawn: 0,
};

function nonNegative(value: unknown): number {
  const minor = toPesewas(value);
  return minor > 0 ? minor : 0;
}

/** Normalise declared adjustments to non-negative pesewas. */
export function normalizeOpeningAdjustments(
  input: Partial<Record<keyof OpeningAdjustments, unknown>> | null | undefined
): OpeningAdjustments {
  return {
    cashAdded: fromPesewas(nonNegative(input?.cashAdded)),
    floatAdded: fromPesewas(nonNegative(input?.floatAdded)),
    cashWithdrawn: fromPesewas(nonNegative(input?.cashWithdrawn)),
    floatWithdrawn: fromPesewas(nonNegative(input?.floatWithdrawn)),
  };
}

export function hasOpeningAdjustments(adjustments: OpeningAdjustments): boolean {
  return (
    toPesewas(adjustments.cashAdded) !== 0 ||
    toPesewas(adjustments.floatAdded) !== 0 ||
    toPesewas(adjustments.cashWithdrawn) !== 0 ||
    toPesewas(adjustments.floatWithdrawn) !== 0
  );
}

export interface OpeningReconciliation {
  hasPrior: boolean;
  previousBusinessDate: string | null;
  previousCash: number;
  previousFloat: number;
  previousTotal: number;

  cashAdded: number;
  floatAdded: number;
  cashWithdrawn: number;
  floatWithdrawn: number;
  additionsTotal: number;
  withdrawalsTotal: number;

  /** Previous close plus/minus documented adjustments, per pocket. */
  expectedCash: number;
  expectedFloat: number;
  expectedTotal: number;

  actualCash: number;
  actualFloat: number;
  actualTotal: number;

  /** Actual opening minus the expected opening. Positive means more money. */
  cashDifference: number;
  floatDifference: number;
  totalDifference: number;

  /** GH₵1 materiality, applied per pocket exactly as before. */
  material: boolean;
  /** True when management documented any addition or collection. */
  documentedAdjustment: boolean;
}

/**
 * Compare today's actual opening with the previous close plus documented float
 * adjustments.
 *
 * Without a previous close there is nothing to reconcile against: the first
 * opening of a branch is manual and is never treated as a discrepancy.
 */
export function reconcileOpening(input: {
  previous: { cash: unknown; float: unknown; businessDate?: Date | string | null } | null;
  adjustments?: Partial<Record<keyof OpeningAdjustments, unknown>> | null;
  actualCash: unknown;
  actualFloat: unknown;
}): OpeningReconciliation {
  const adjustments = normalizeOpeningAdjustments(input.adjustments);
  const actualCashMinor = toPesewas(input.actualCash);
  const actualFloatMinor = toPesewas(input.actualFloat);

  if (!input.previous) {
    const cashAdded = toPesewas(adjustments.cashAdded);
    const floatAdded = toPesewas(adjustments.floatAdded);
    const cashWithdrawn = toPesewas(adjustments.cashWithdrawn);
    const floatWithdrawn = toPesewas(adjustments.floatWithdrawn);
    return {
      hasPrior: false,
      previousBusinessDate: null,
      previousCash: 0,
      previousFloat: 0,
      previousTotal: 0,
      cashAdded,
      floatAdded,
      cashWithdrawn,
      floatWithdrawn,
      additionsTotal: fromPesewas(cashAdded + floatAdded),
      withdrawalsTotal: fromPesewas(cashWithdrawn + floatWithdrawn),
      expectedCash: 0,
      expectedFloat: 0,
      expectedTotal: 0,
      actualCash: fromPesewas(actualCashMinor),
      actualFloat: fromPesewas(actualFloatMinor),
      actualTotal: fromPesewas(actualCashMinor + actualFloatMinor),
      cashDifference: fromPesewas(actualCashMinor),
      floatDifference: fromPesewas(actualFloatMinor),
      totalDifference: fromPesewas(actualCashMinor + actualFloatMinor),
      material: false,
      documentedAdjustment: hasOpeningAdjustments(adjustments),
    };
  }

  const previousCash = toPesewas(input.previous.cash);
  const previousFloat = toPesewas(input.previous.float);
  const cashAdded = toPesewas(adjustments.cashAdded);
  const floatAdded = toPesewas(adjustments.floatAdded);
  const cashWithdrawn = toPesewas(adjustments.cashWithdrawn);
  const floatWithdrawn = toPesewas(adjustments.floatWithdrawn);

  const expectedCash = previousCash + cashAdded - cashWithdrawn;
  const expectedFloat = previousFloat + floatAdded - floatWithdrawn;
  const cashDifference = actualCashMinor - expectedCash;
  const floatDifference = actualFloatMinor - expectedFloat;

  // GH₵1.00 boundary, per pocket. Rounding noise below one cedi is treated as
  // the same position, exactly as the existing rule did.
  const material =
    Math.abs(cashDifference) >= 100 || Math.abs(floatDifference) >= 100;

  return {
    hasPrior: true,
    previousBusinessDate: input.previous.businessDate
      ? businessDateKey(input.previous.businessDate)
      : null,
    previousCash: fromPesewas(previousCash),
    previousFloat: fromPesewas(previousFloat),
    previousTotal: fromPesewas(previousCash + previousFloat),
    cashAdded: fromPesewas(cashAdded),
    floatAdded: fromPesewas(floatAdded),
    cashWithdrawn: fromPesewas(cashWithdrawn),
    floatWithdrawn: fromPesewas(floatWithdrawn),
    additionsTotal: fromPesewas(cashAdded + floatAdded),
    withdrawalsTotal: fromPesewas(cashWithdrawn + floatWithdrawn),
    expectedCash: fromPesewas(expectedCash),
    expectedFloat: fromPesewas(expectedFloat),
    expectedTotal: fromPesewas(expectedCash + expectedFloat),
    actualCash: fromPesewas(actualCashMinor),
    actualFloat: fromPesewas(actualFloatMinor),
    actualTotal: fromPesewas(actualCashMinor + actualFloatMinor),
    cashDifference: fromPesewas(cashDifference),
    floatDifference: fromPesewas(floatDifference),
    totalDifference: fromPesewas(actualCashMinor + actualFloatMinor - (expectedCash + expectedFloat)),
    material,
    documentedAdjustment: hasOpeningAdjustments(adjustments),
  };
}

/** A management float adjustment must carry a reason before the day closes. */
export function isOpeningAdjustmentNoteMissing(
  adjustments: OpeningAdjustments,
  note: string | null | undefined
): boolean {
  if (!hasOpeningAdjustments(adjustments)) return false;
  return (note ?? "").trim().length < OPENING_ADJUSTMENT_NOTE_MIN_LENGTH;
}

/**
 * Compare a newly entered historical close with the opening already recorded on
 * the next business day.
 *
 * The next day's opening may itself carry documented float adjustments, so the
 * comparison is against its expected opening, not merely the raw close. A
 * material difference is reported, never applied: the newer record is never
 * rewritten.
 */
export function compareHistoricalCloseWithNextOpening(input: {
  previousClose: { cash: unknown; float: unknown };
  nextOpening: { cash: unknown; float: unknown; adjustments?: OpeningAdjustments | null };
}): {
  expectedCash: number;
  expectedFloat: number;
  actualCash: number;
  actualFloat: number;
  cashDifference: number;
  floatDifference: number;
  totalDifference: number;
  material: boolean;
} {
  const previousCash = toPesewas(input.previousClose.cash);
  const previousFloat = toPesewas(input.previousClose.float);
  const adjustments = normalizeOpeningAdjustments(input.nextOpening.adjustments);
  const expectedCash =
    previousCash + toPesewas(adjustments.cashAdded) - toPesewas(adjustments.cashWithdrawn);
  const expectedFloat =
    previousFloat + toPesewas(adjustments.floatAdded) - toPesewas(adjustments.floatWithdrawn);
  const actualCash = toPesewas(input.nextOpening.cash);
  const actualFloat = toPesewas(input.nextOpening.float);
  const cashDifference = actualCash - expectedCash;
  const floatDifference = actualFloat - expectedFloat;
  return {
    expectedCash: fromPesewas(expectedCash),
    expectedFloat: fromPesewas(expectedFloat),
    actualCash: fromPesewas(actualCash),
    actualFloat: fromPesewas(actualFloat),
    cashDifference: fromPesewas(cashDifference),
    floatDifference: fromPesewas(floatDifference),
    totalDifference: fromPesewas(cashDifference + floatDifference),
    material:
      Math.abs(cashDifference) >= 100 || Math.abs(floatDifference) >= 100,
  };
}

/** Display label for a report's date position, never a technical term. */
export function reportTimingLabel(input: {
  businessDate: Date | string;
  createdAt?: Date | string | null;
  submittedAt?: Date | string | null;
  status: string;
}): "current_day" | "late_draft" | "late_submitted" | "submitted" {
  const late = isLateEntry({ businessDate: input.businessDate, createdAt: input.createdAt });
  if (input.status === "draft") return late ? "late_draft" : "current_day";
  return late || wasSubmittedLate(input) ? "late_submitted" : "submitted";
}
