"use client";

/**
 * Read-only view of the day's Quick Transactions, shown inside the
 * End-of-Day Report.
 *
 * The report is where the agent counts cash and finishes the day; it is not a
 * place to enter individual transactions, so this card has no entry form. It
 * shows what was recorded during the day, the totals the report derives from
 * them, and — for a draft day only — the audited reversal path for a mistake.
 * Nothing here can rewrite history: a reversal writes a new offsetting row.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Receipt, Undo2 } from "lucide-react";
import CediAmount from "@/components/CediAmount";
import {
  getAccountLedgerView,
  reverseMomoTransaction,
  type AccountLedgerView,
} from "@/lib/actions/momo-ledger.actions";
import type { LedgerSummary } from "@/lib/momo-ledger";

export default function QuickTransactionSummary({
  accountId,
  status,
  onSummaryChange,
}: {
  accountId: string;
  status: string;
  onSummaryChange?: (summary: LedgerSummary | null) => void;
}) {
  const [view, setView] = useState<AccountLedgerView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reverseFor, setReverseFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const loaded = await getAccountLedgerView(accountId);
      setView(loaded);
      onSummaryChange?.(loaded?.summary ?? null);
    } catch {
      setError("Today's Quick Transactions could not be loaded.");
      onSummaryChange?.(null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleReverse() {
    if (!reverseFor || busyId) return;
    setBusyId(reverseFor);
    setError("");
    setNotice("");
    try {
      const result = await reverseMomoTransaction({ transactionId: reverseFor, reason });
      if (!result.success) {
        setError(result.error ?? "The reversal could not be recorded.");
        return;
      }
      setNotice("Reversal saved. The original entry is kept in the history.");
      setReverseFor(null);
      setReason("");
      await load();
    } catch {
      setError("The reversal could not be recorded.");
    } finally {
      setBusyId(null);
    }
  }

  const draft = status === "draft";
  const summary = view?.summary;
  const entries = (view?.entries ?? []).filter(
    (entry) => entry.type === "cash_in" || entry.type === "cash_out" || entry.type === "airtime_sale"
  );

  if (loading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[var(--shadow-card)] sm:p-5">
        <div className="h-5 w-48 animate-pulse rounded bg-slate-100" aria-hidden />
        <div className="mt-3 h-16 animate-pulse rounded-xl bg-slate-100" aria-hidden />
        <p className="sr-only">Loading today&apos;s Quick Transactions…</p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="quick-summary-heading"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[var(--shadow-card)] sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-700">
            Quick Transaction
          </p>
          <h2 id="quick-summary-heading" className="mt-0.5 text-base font-bold text-slate-900">
            Transactions recorded today
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {summary && summary.entryCount > 0
              ? draft
                ? "These are added to today's report automatically. You only count the closing cash and E-cash below."
                : "Individual transactions recorded for this submitted day. Manual totals entered at End-of-Day are included in the report below."
              : draft
                ? "No customer transactions were recorded today. You can still complete this report with your daily totals."
                : "No individual customer transactions were recorded for this day. The report below shows the totals entered at End-of-Day."}
          </p>
        </div>
        <Link
          href={draft ? "/worker/dashboard" : "/worker/transactions"}
          className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:text-brand-900"
        >
          {draft ? "Record on dashboard" : "Open transaction history"}{" "}
          <ArrowRight size={14} aria-hidden />
        </Link>
      </div>

      {error && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle size={16} className="mt-0.5 flex-none" aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <CheckCircle2 size={16} className="mt-0.5 flex-none" aria-hidden />
          <span>{notice}</span>
        </p>
      )}

      {summary && summary.entryCount > 0 && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-5">
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Cash In
              </dt>
              <dd className="tnum text-sm font-bold text-emerald-700">
                <CediAmount amount={summary.cashIn} />
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Cash Out
              </dt>
              <dd className="tnum text-sm font-bold text-sky-700">
                <CediAmount amount={summary.cashOut} />
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Airtime
              </dt>
              <dd className="tnum text-sm font-bold text-amber-700">
                <CediAmount amount={summary.airtimeSold} />
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Transaction commission
              </dt>
              <dd className="tnum text-sm font-bold text-slate-800">
                <CediAmount amount={summary.transactionCommission} />
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                Entries
              </dt>
              <dd className="tnum text-sm font-bold text-slate-800">{summary.entryCount}</dd>
            </div>
          </dl>

          <p className="mt-2 text-xs text-slate-500">
            {draft
              ? "Amounts above are from individual transactions. Enter any remaining totals and additional commission in End-of-Day below."
              : "Amounts above are from individual transactions. The totals below include any remaining manual entries entered at End-of-Day, each counted once."}
          </p>

          <ul className="mt-3 divide-y divide-slate-100">
            {entries.slice(0, 8).map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800">
                    {entry.typeLabel} · {entry.networkLabel}
                    {entry.status !== "recorded" && (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                        {entry.status}
                      </span>
                    )}
                  </p>
                  {entry.recipientName && (
                    <p className="truncate text-xs font-medium text-slate-700">
                      {entry.recipientName}
                    </p>
                  )}
                  <p className="truncate text-[11px] text-slate-600">
                    {entry.customerPhone ? entry.customerPhone : "Phone not recorded (historical entry)"}
                  </p>
                  <p className="truncate font-mono text-[11px] text-slate-500">
                    {entry.reference}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <span className="tnum block text-sm font-semibold text-slate-900">
                      <CediAmount amount={entry.amount} />
                    </span>
                    {entry.commissionAmount > 0 && (
                      <span className="tnum block text-[11px] text-emerald-700">
                        Commission <CediAmount amount={entry.commissionAmount} />
                      </span>
                    )}
                  </div>
                  {draft && entry.status === "recorded" && (
                    <button
                      type="button"
                      onClick={() => {
                        setReverseFor(entry.id);
                        setReason("");
                        setError("");
                        setNotice("");
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    >
                      <Undo2 size={12} aria-hidden /> Fix
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {reverseFor && (
            <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-950">Reverse this transaction</p>
              <p className="mt-0.5 text-xs text-amber-900">
                The entry stays in the history and a matching reversal is added, so the totals
                stay correct and nothing is silently deleted.
              </p>
              <label htmlFor="reverse-reason" className="form-label mt-2 block">
                Why is it wrong?
              </label>
              <textarea
                id="reverse-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 w-full"
                placeholder="For example: wrong amount keyed, customer paid GH₵50 not GH₵500"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleReverse()}
                  disabled={busyId !== null || reason.trim().length < 10}
                  className="btn btn-primary btn-sm"
                >
                  {busyId ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
                  Save reversal
                </button>
                <button
                  type="button"
                  onClick={() => setReverseFor(null)}
                  className="btn btn-secondary btn-sm"
                >
                  Cancel
                </button>
              </div>
              {reason.trim().length > 0 && reason.trim().length < 10 && (
                <p className="mt-1 text-xs text-amber-900">
                  Add at least 10 characters so the reason is useful later.
                </p>
              )}
            </div>
          )}
        </>
      )}

      {(!summary || summary.entryCount === 0) && (
        <p className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-slate-200 px-3 py-3 text-sm text-slate-500">
          <Receipt size={16} aria-hidden />
          {draft
            ? "Nothing recorded yet. That is fine — enter your daily totals below."
            : "No individual customer transactions were recorded for this day. The report below shows the totals entered at End-of-Day."}
        </p>
      )}
    </section>
  );
}
