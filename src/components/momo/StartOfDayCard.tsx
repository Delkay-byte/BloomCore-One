"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, Landmark, Loader2, PlayCircle } from "lucide-react";
import CediAmount from "@/components/CediAmount";
import { formatDate } from "@/lib/utils";
import {
  getStartOfDayStatus,
  startBusinessDay,
  type StartOfDayStatus,
} from "@/lib/actions/start-of-day.actions";
import { isMaterialOpeningDifference } from "@/lib/start-of-day";

function parseAmount(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export default function StartOfDayCard({
  onStarted,
}: {
  onStarted?: () => void;
}) {
  const [status, setStatus] = useState<StartOfDayStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const [openingCash, setOpeningCash] = useState("");
  const [openingFloat, setOpeningFloat] = useState("");
  const [cashReasonCode, setCashReasonCode] = useState("");
  const [cashReasonOther, setCashReasonOther] = useState("");
  const [floatReasonCode, setFloatReasonCode] = useState("");
  const [floatReasonOther, setFloatReasonOther] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const loaded = await getStartOfDayStatus();
      setStatus(loaded);
      if (loaded) {
        const suggestedCash =
          loaded.legacyDraft && loaded.legacyOpeningCash !== null
            ? loaded.legacyOpeningCash
            : loaded.previous.available
              ? loaded.previous.closingCash
              : null;
        const suggestedFloat =
          loaded.legacyDraft && loaded.legacyOpeningFloat !== null
            ? loaded.legacyOpeningFloat
            : loaded.previous.available
              ? loaded.previous.closingMomoFloat
              : null;
        setOpeningCash((current) =>
          current !== "" ? current : suggestedCash !== null ? String(suggestedCash) : ""
        );
        setOpeningFloat((current) =>
          current !== "" ? current : suggestedFloat !== null ? String(suggestedFloat) : ""
        );
      }
    } catch {
      setError("Business day status could not be loaded. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cashValue = parseAmount(openingCash);
  const floatValue = parseAmount(openingFloat);
  const previousCash = status?.previous.available ? status.previous.closingCash : null;
  const previousFloat = status?.previous.available ? status.previous.closingMomoFloat : null;
  const cashDiffMaterial =
    cashValue !== null && isMaterialOpeningDifference(cashValue, previousCash);
  const floatDiffMaterial =
    floatValue !== null && isMaterialOpeningDifference(floatValue, previousFloat);
  const reasons = useMemo(() => status?.reasons ?? [], [status]);

  async function handleStart() {
    if (saving || !status) return;
    if (cashValue === null) {
      setError("Enter the opening physical cash you counted. Enter 0 if there is none.");
      return;
    }
    if (floatValue === null) {
      setError("Enter the opening E-cash you counted. Enter 0 if there is none.");
      return;
    }
    if (cashDiffMaterial && !cashReasonCode) {
      setError("Choose why today's opening physical cash is different from yesterday's closing amount.");
      return;
    }
    if (cashDiffMaterial && cashReasonCode === "other" && cashReasonOther.trim().length < 10) {
      setError("Explain the reason for the physical cash difference (at least 10 characters).");
      return;
    }
    if (floatDiffMaterial && !floatReasonCode) {
      setError("Choose why today's opening E-cash is different from yesterday's closing amount.");
      return;
    }
    if (floatDiffMaterial && floatReasonCode === "other" && floatReasonOther.trim().length < 10) {
      setError("Explain the reason for the E-cash difference (at least 10 characters).");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await startBusinessDay({
        openingCash: cashValue,
        openingMomoFloat: floatValue,
        cashReasonCode: cashDiffMaterial ? cashReasonCode : null,
        cashReasonOther: cashDiffMaterial ? cashReasonOther : null,
        floatReasonCode: floatDiffMaterial ? floatReasonCode : null,
        floatReasonOther: floatDiffMaterial ? floatReasonOther : null,
      });
      if (!result.success) {
        setError(result.error ?? "The business day could not be started. Try again.");
        await load();
        return;
      }
      await load();
      onStarted?.();
    } catch {
      setError("The business day could not be started. Try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <section id="start-of-day" aria-label="Start business day" className="rounded-2xl border border-indigo-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="h-5 w-44 animate-pulse rounded bg-slate-100" aria-hidden />
        <div className="mt-3 h-16 animate-pulse rounded-xl bg-slate-100" aria-hidden />
        <p className="sr-only">Loading business day status…</p>
      </section>
    );
  }

  if (!status) return null;

  if (status.state !== "not_started") {
    const open = status.state === "open";
    return (
      <section
        id="start-of-day"
        aria-labelledby="start-of-day-heading"
        className={`rounded-2xl border p-5 shadow-sm sm:p-6 ${open ? "border-indigo-200 bg-indigo-50/50" : "border-emerald-200 bg-emerald-50/50"}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className={`rounded-xl p-2 ${open ? "bg-indigo-600 text-white" : "bg-emerald-600 text-white"}`} aria-hidden>
              {open ? <Landmark size={18} /> : <CheckCircle2 size={18} />}
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
                Step 1 · Start Business Day
              </p>
              <h2 id="start-of-day-heading" className="text-lg font-semibold text-slate-900">
                {open ? "Business day is open" : "Business day submitted"}
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                {formatDate(status.businessDate)} · Opening physical cash{" "}
                <CediAmount amount={status.openingCash ?? 0} /> · E-cash{" "}
                <CediAmount amount={status.openingMomoFloat ?? 0} />
              </p>
            </div>
          </div>
          {open && status.accountId && (
            <Link href={`/worker/daily/${status.accountId}`} className="btn btn-primary btn-sm">
              Open end-of-day <ArrowRight size={14} aria-hidden />
            </Link>
          )}
        </div>
        {status.blockedReason && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {status.blockedReason}
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      id="start-of-day"
      aria-labelledby="start-of-day-heading"
      className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-indigo-600 p-2 text-white" aria-hidden>
          <PlayCircle size={18} />
        </span>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-indigo-700">
            Step 1 · Start Business Day
          </p>
          <h2 id="start-of-day-heading" className="text-lg font-semibold text-slate-900">
            {status.legacyDraft ? "Confirm opening money for today's draft" : "Confirm your opening money"}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Check the money you actually have before trading today. Yesterday&apos;s closing is only a
            suggestion — change it to the amount you counted.
          </p>
        </div>
      </div>

      {!status.canStart && status.blockedReason ? (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {status.blockedReason}
        </p>
      ) : (
        <>
          {status.legacyDraft && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
              <p className="font-semibold">Existing draft needs opening confirmation</p>
              <p className="mt-0.5 text-xs">
                Today&apos;s draft was created before Start Business Day. Your saved draft data is
                kept. Confirm the actual opening physical cash and E-cash to continue. The original
                draft values are preserved in the record.
              </p>
              {status.legacyOpeningCash !== null && status.legacyOpeningFloat !== null && (
                <p className="mt-1 text-xs">
                  Saved draft opening: physical cash{" "}
                  <CediAmount amount={status.legacyOpeningCash} /> · E-cash{" "}
                  <CediAmount amount={status.legacyOpeningFloat} />. These are shown below for
                  confirmation.
                </p>
              )}
            </div>
          )}

          {status.previous.available && (
            <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-3 text-sm text-indigo-900">
              <p className="font-semibold">
                Yesterday&apos;s closing ({formatDate(status.previous.businessDate ?? "")})
              </p>
              <p className="mt-0.5 text-xs">
                Physical cash <CediAmount amount={status.previous.closingCash} /> · E-cash{" "}
                <CediAmount amount={status.previous.closingMomoFloat} />. These values are filled in
                below as a suggestion.
              </p>
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="start-opening-cash" className="form-label">
                Opening physical cash
              </label>
              <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-indigo-600">
                <span className="text-sm font-semibold text-slate-500" aria-hidden>GH₵</span>
                <input
                  id="start-opening-cash"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={openingCash}
                  onChange={(event) => {
                    setOpeningCash(event.target.value);
                    setError("");
                  }}
                  className="amount-input !border-0 !bg-transparent !px-2 !py-2.5 !shadow-none"
                />
              </div>
            </div>
            <div>
              <label htmlFor="start-opening-float" className="form-label">
                Opening E-cash
              </label>
              <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-indigo-600">
                <span className="text-sm font-semibold text-slate-500" aria-hidden>GH₵</span>
                <input
                  id="start-opening-float"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={openingFloat}
                  onChange={(event) => {
                    setOpeningFloat(event.target.value);
                    setError("");
                  }}
                  className="amount-input !border-0 !bg-transparent !px-2 !py-2.5 !shadow-none"
                />
              </div>
            </div>
          </div>

          {cashDiffMaterial && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-950">
                Why is today&apos;s opening physical cash different from yesterday&apos;s closing amount?
              </p>
              <p className="mt-0.5 text-xs text-amber-900">
                Yesterday closed at <CediAmount amount={previousCash ?? 0} />. Today you counted{" "}
                <CediAmount amount={cashValue ?? 0} /> (difference{" "}
                <CediAmount amount={(cashValue ?? 0) - (previousCash ?? 0)} showSign />).
              </p>
              <label htmlFor="start-cash-reason" className="form-label mt-2 block">
                Reason
              </label>
              <select
                id="start-cash-reason"
                value={cashReasonCode}
                onChange={(event) => {
                  setCashReasonCode(event.target.value);
                  setError("");
                }}
                className="mt-1 w-full"
              >
                <option value="">Choose a reason</option>
                {reasons.map((reason) => (
                  <option key={reason.code} value={reason.code}>
                    {reason.label}
                  </option>
                ))}
              </select>
              {cashReasonCode === "other" && (
                <textarea
                  rows={2}
                  maxLength={400}
                  value={cashReasonOther}
                  onChange={(event) => setCashReasonOther(event.target.value)}
                  placeholder="Explain the reason (at least 10 characters)"
                  className="mt-2 w-full"
                  aria-label="Explain the physical cash opening difference"
                />
              )}
            </div>
          )}

          {floatDiffMaterial && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-950">
                Why is today&apos;s opening E-cash different from yesterday&apos;s closing amount?
              </p>
              <p className="mt-0.5 text-xs text-amber-900">
                Yesterday closed at <CediAmount amount={previousFloat ?? 0} />. Today you counted{" "}
                <CediAmount amount={floatValue ?? 0} /> (difference{" "}
                <CediAmount amount={(floatValue ?? 0) - (previousFloat ?? 0)} showSign />).
              </p>
              <label htmlFor="start-float-reason" className="form-label mt-2 block">
                Reason
              </label>
              <select
                id="start-float-reason"
                value={floatReasonCode}
                onChange={(event) => {
                  setFloatReasonCode(event.target.value);
                  setError("");
                }}
                className="mt-1 w-full"
              >
                <option value="">Choose a reason</option>
                {reasons.map((reason) => (
                  <option key={reason.code} value={reason.code}>
                    {reason.label}
                  </option>
                ))}
              </select>
              {floatReasonCode === "other" && (
                <textarea
                  rows={2}
                  maxLength={400}
                  value={floatReasonOther}
                  onChange={(event) => setFloatReasonOther(event.target.value)}
                  placeholder="Explain the reason (at least 10 characters)"
                  className="mt-2 w-full"
                  aria-label="Explain the E-cash opening difference"
                />
              )}
            </div>
          )}

          {error && (
            <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
              <AlertTriangle size={16} className="mt-0.5 flex-none" aria-hidden />
              <span>{error}</span>
            </p>
          )}

          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={saving}
            aria-busy={saving}
            className="btn btn-primary mt-4 min-h-[3rem] w-full justify-center sm:w-auto"
          >
            {saving ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden /> Starting…
              </>
            ) : (
              "Start Business Day"
            )}
          </button>
        </>
      )}
    </section>
  );
}
