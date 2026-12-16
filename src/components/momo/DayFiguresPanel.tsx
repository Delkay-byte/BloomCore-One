"use client";

/**
 * Commission, debts collected, other income and expenses for a ledger-backed
 * day.
 *
 * These belong to the end-of-day report, not to Quick Transaction: they are the
 * agent's own daily figures, not a customer's transaction. On a ledger-backed
 * day the report hides the manual fields so the same money cannot be counted
 * twice, which means this card is the only place they can be entered. Each save
 * writes an audited ledger row and the report re-derives the totals from rows.
 */

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, Plus } from "lucide-react";
import { recordDayFigure } from "@/lib/actions/quick-transaction.actions";
import type { LedgerSummary } from "@/lib/momo-ledger";

const FIGURES = [
  { type: "debts_collected", label: "Debts collected", hint: "Money paid back to you today." },
  { type: "other_income", label: "Other income", hint: "Approved income that is not commission." },
  { type: "expense", label: "Expense", hint: "A business cost you paid from cash." },
] as const;

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function DayFiguresPanel({
  accountId,
  onSummaryChange,
}: {
  accountId: string;
  onSummaryChange?: (summary: LedgerSummary) => void;
}) {
  const [type, setType] = useState<string>("debts_collected");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const key = useRef(newKey());

  async function handleAdd() {
    if (saving) return;
    const value = Number.parseFloat(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    setSaving(true);
    setError("");
    setSaved("");
    try {
      const result = await recordDayFigure({
        accountId,
        type,
        amount: value,
        note,
        idempotencyKey: key.current,
      });
      if (!result.success || !result.data) {
        setError(result.error ?? "That figure could not be saved.");
        return;
      }
      const label = FIGURES.find((figure) => figure.type === type)?.label ?? "Figure";
      setSaved(`${label} added. The totals below updated.`);
      onSummaryChange?.(result.data.summary);
      setAmount("");
      setNote("");
      key.current = newKey();
    } catch {
      setError("That figure could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div id="day-figures" className="sm:col-span-2 rounded-xl border border-sky-200 bg-sky-50/60 p-3">
      <p className="text-sm font-bold text-sky-950">Today&apos;s other figures</p>
      <p className="mt-0.5 text-xs text-sky-900">
        Debts collected, other income and expenses are added here because this day is built from
        recorded transactions. Commission not already captured on transactions goes in the
        &ldquo;Additional commission earned today&rdquo; field instead. Each entry is saved once,
        so nothing is counted twice.
      </p>

      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end">
        <label htmlFor="day-figure-type" className="block text-xs font-semibold text-slate-700">
          What is it?
          <select
            id="day-figure-type"
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setError("");
              setSaved("");
            }}
            className="mt-1 w-full"
          >
            {FIGURES.map((figure) => (
              <option key={figure.type} value={figure.type}>
                {figure.label}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="day-figure-amount" className="block text-xs font-semibold text-slate-700">
          Amount
          <span className="mt-1 flex items-center rounded-lg border border-slate-300 bg-white px-2 focus-within:border-brand-500">
            <span className="text-xs font-semibold text-slate-500" aria-hidden>
              GH₵
            </span>
            <input
              id="day-figure-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setError("");
                setSaved("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleAdd();
                }
              }}
              className="amount-input !border-0 !bg-transparent !px-1.5 !py-2 !shadow-none"
            />
          </span>
        </label>
        <button
          type="button"
          onClick={() => void handleAdd()}
          disabled={saving}
          className="btn btn-secondary min-h-[2.5rem] justify-center"
        >
          {saving ? (
            <Loader2 size={14} className="animate-spin" aria-hidden />
          ) : (
            <Plus size={14} aria-hidden />
          )}
          Add
        </button>
      </div>

      <label className="mt-2 block text-xs font-semibold text-slate-700">
        Note (optional)
        <input
          type="text"
          maxLength={300}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="For example: transport to the bank"
          className="mt-1 w-full"
        />
      </label>

      <p className="mt-1 text-[11px] text-sky-900">
        {FIGURES.find((figure) => figure.type === type)?.hint}
      </p>

      <div aria-live="polite" className="mt-2">
        {error && <p className="text-xs font-semibold text-red-700">{error}</p>}
        {saved && !error && (
          <p className="flex items-center gap-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 size={12} aria-hidden /> {saved}
          </p>
        )}
      </div>

      <p className="mt-2 text-[11px] text-sky-900">
        Tip: each entry is added once. If you make a mistake, use <strong>Fix</strong> on the
        transaction above to reverse it — nothing is deleted.
      </p>
    </div>
  );
}
