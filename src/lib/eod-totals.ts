/**
 * End-of-Day transaction totals.
 *
 * A day can mix:
 *   - transactions recorded individually with Quick Transaction (digital), and
 *   - a manual remainder for transactions handled but not entered digitally.
 *
 * The two are stored separately and added once, so a mixed day never double
 * counts. These helpers derive the three figures the End-of-Day screen and the
 * saved report must show: recorded, additional manual, and combined.
 */

export interface DailyTransactionBreakdown {
  recordedCashIn: number;
  recordedCashOut: number;
  recordedAirtime: number;
  additionalCashIn: number;
  additionalCashOut: number;
  additionalAirtime: number;
  combinedCashIn: number;
  combinedCashOut: number;
  combinedAirtime: number;
}

function money(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  const rounded = Math.round((parsed + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Split stored combined totals into recorded and additional manual parts.
 * `manual*` holds only the remainder entered at End-of-Day, so recorded is
 * `combined - manual`, floored at zero for historical rows.
 */
export function splitDailyTransactionTotals(input: {
  totalCashIn?: unknown;
  totalCashOut?: unknown;
  totalAirtimeSold?: unknown;
  manualCashIn?: unknown;
  manualCashOut?: unknown;
  manualAirtimeSale?: unknown;
}): DailyTransactionBreakdown {
  const combinedCashIn = money(input.totalCashIn);
  const combinedCashOut = money(input.totalCashOut);
  const combinedAirtime = money(input.totalAirtimeSold);
  const additionalCashIn = money(input.manualCashIn);
  const additionalCashOut = money(input.manualCashOut);
  const additionalAirtime = money(input.manualAirtimeSale);

  return {
    recordedCashIn: Math.max(0, money(combinedCashIn - additionalCashIn)),
    recordedCashOut: Math.max(0, money(combinedCashOut - additionalCashOut)),
    recordedAirtime: Math.max(0, money(combinedAirtime - additionalAirtime)),
    additionalCashIn,
    additionalCashOut,
    additionalAirtime,
    combinedCashIn,
    combinedCashOut,
    combinedAirtime,
  };
}

/** Combine recorded ledger totals with manual remainders, each counted once. */
export function combineDailyTransactionTotals(input: {
  recordedCashIn?: unknown;
  recordedCashOut?: unknown;
  recordedAirtime?: unknown;
  additionalCashIn?: unknown;
  additionalCashOut?: unknown;
  additionalAirtime?: unknown;
}): DailyTransactionBreakdown {
  const recordedCashIn = money(input.recordedCashIn);
  const recordedCashOut = money(input.recordedCashOut);
  const recordedAirtime = money(input.recordedAirtime);
  const additionalCashIn = money(input.additionalCashIn);
  const additionalCashOut = money(input.additionalCashOut);
  const additionalAirtime = money(input.additionalAirtime);
  return {
    recordedCashIn,
    recordedCashOut,
    recordedAirtime,
    additionalCashIn,
    additionalCashOut,
    additionalAirtime,
    combinedCashIn: money(recordedCashIn + additionalCashIn),
    combinedCashOut: money(recordedCashOut + additionalCashOut),
    combinedAirtime: money(recordedAirtime + additionalAirtime),
  };
}
