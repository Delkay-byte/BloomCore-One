"use client";

/**
 * Quick Transaction — the dashboard's fast path for one customer.
 *
 * Deliberately separate from the end-of-day report: it records what a customer
 * just did, then gets out of the way. Three taps and an amount is the target
 * path. Everything optional (provider reference, note, time) lives behind
 * "More details" so it never stands between the agent and the next customer.
 *
 * The panel stays open after a save and keeps a short running total, because
 * the next customer is already at the counter.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Phone,
  Plus,
  Smartphone,
  UserRound,
} from "lucide-react";
import { normalizeGhanaPhone, formatPhone } from "@/lib/customer-phone";
import { normalizeRecipientName, requiresRecipientName } from "@/lib/recipient-name";
import {
  getQuickTransactionDay,
  recordQuickTransaction,
  type QuickTransactionDay,
} from "@/lib/actions/quick-transaction.actions";
import CediAmount from "@/components/CediAmount";
import type { LedgerSummary } from "@/lib/momo-ledger";

const TYPES = [
  {
    value: "cash_in",
    label: "Cash In",
    hint: "Customer gives you cash",
    icon: ArrowDownLeft,
    tone: "emerald",
  },
  {
    value: "cash_out",
    label: "Cash Out",
    hint: "Customer takes cash",
    icon: ArrowUpRight,
    tone: "sky",
  },
  {
    value: "airtime_sale",
    label: "Airtime Sale",
    hint: "Customer buys airtime",
    icon: Smartphone,
    tone: "amber",
  },
] as const;

const NETWORKS = [
  { value: "mtn", label: "MTN" },
  { value: "telecel", label: "Telecel" },
  { value: "at_money", label: "AT" },
  { value: "other", label: "Other" },
] as const;

function newKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Internal reference the agent never has to invent: QT-YYMMDD-XXXX. */
function newReference(businessDate: string): string {
  const stamp = businessDate.replace(/-/g, "").slice(2);
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let suffix = "";
  const bytes = new Uint8Array(4);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) {
    suffix += alphabet[(bytes[i] || Math.floor(Math.random() * 256)) % alphabet.length];
  }
  return `QT-${stamp}-${suffix}`;
}

function nowValue(businessDate: string): string {
  const now = new Date();
  const hh = String(now.getUTCHours()).padStart(2, "0");
  const mm = String(now.getUTCMinutes()).padStart(2, "0");
  return `${businessDate}T${hh}:${mm}`;
}

export default function QuickTransactionPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState<QuickTransactionDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [type, setType] = useState<string>("cash_in");
  const [network, setNetwork] = useState<string>("mtn");
  const [customerPhone, setCustomerPhone] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [amount, setAmount] = useState("");
  const [commissionAmount, setCommissionAmount] = useState("");
  const [reference, setReference] = useState("");
  const [externalReference, setExternalReference] = useState("");
  const [note, setNote] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [showMore, setShowMore] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ label: string; amount: number; reference: string } | null>(null);
  const [summary, setSummary] = useState<LedgerSummary | null>(null);
  const idempotencyKey = useRef(newKey());

  const amountRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await getQuickTransactionDay();
      setDay(data);
      setSummary(data?.summary ?? null);
      if (data) {
        setOccurredAt((current) => current || nowValue(data.businessDate));
        setReference((current) => current || newReference(data.businessDate));
      }
    } catch {
      setLoadError("Quick Transaction could not be loaded. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (open && !loading) {
      // Opening the panel should put the cursor where the agent starts: amount.
      const timer = setTimeout(() => amountRef.current?.focus(), 120);
      return () => clearTimeout(timer);
    }
  }, [open, loading]);

  async function handleSave() {
    if (saving || !day) return;
    if (!day.canRecord) {
      setError(day.blockedReason ?? "Start your business day before recording a transaction.");
      return;
    }
    const phone = normalizeGhanaPhone(customerPhone);
    if (!phone.ok) {
      setError(phone.error);
      return;
    }
    let nameForCashIn: string | null = null;
    if (requiresRecipientName(type)) {
      const name = normalizeRecipientName(recipientName);
      if (!name.ok) {
        setError(name.error);
        return;
      }
      nameForCashIn = name.name;
    }
    const value = Number.parseFloat(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter the amount the customer paid or received.");
      amountRef.current?.focus();
      return;
    }
    let commission = 0;
    if (commissionAmount.trim() !== "") {
      commission = Number.parseFloat(commissionAmount);
      if (!Number.isFinite(commission) || commission < 0) {
        setError("Commission must be zero or more. Leave it blank if it is not known.");
        return;
      }
    }
    if (!reference.trim()) {
      setError("A reference is needed. Tap New reference to create one.");
      return;
    }

    setSaving(true);
    setError("");
    setSaved(null);
    try {
      const result = await recordQuickTransaction({
        type,
        network,
        customerPhone: customerPhone.trim(),
        recipientName: nameForCashIn ?? undefined,
        amount: value,
        commissionAmount: commission,
        reference: reference.trim(),
        occurredAt: occurredAt ? new Date(occurredAt).toISOString() : undefined,
        externalReference: externalReference.trim() || null,
        note: note.trim() || undefined,
        idempotencyKey: idempotencyKey.current,
      });

      if (!result.success || !result.data) {
        setError(result.error ?? "The transaction could not be saved. Try again.");
        return;
      }

      const label = TYPES.find((entry) => entry.value === type)?.label ?? "Transaction";
      setSaved({
        label,
        amount: result.data.entry.amount,
        reference: result.data.entry.reference,
      });
      setSummary(result.data.summary);
      setDay((current) =>
        current
          ? {
              ...current,
              accountId: result.data!.accountId,
              summary: result.data!.summary,
              recent: [result.data!.entry, ...current.recent].slice(0, 5),
            }
          : current
      );

      // Ready for the next customer: clear what belongs to this one, keep the
      // type and network because the next customer usually matches.
      setCustomerPhone("");
      setRecipientName("");
      setAmount("");
      setCommissionAmount("");
      setExternalReference("");
      setNote("");
      setShowMore(false);
      idempotencyKey.current = newKey();
      setReference(newReference(day.businessDate));
      amountRef.current?.focus();
    } catch {
      setError("The transaction could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  function startNew() {
    setSaved(null);
    setError("");
    if (day) setReference(newReference(day.businessDate));
    idempotencyKey.current = newKey();
    setCustomerPhone("");
    setRecipientName("");
    setAmount("");
    setCommissionAmount("");
    setExternalReference("");
    setNote("");
    amountRef.current?.focus();
  }

  const canRecord = Boolean(day?.canRecord);
  const selected = TYPES.find((entry) => entry.value === type) ?? TYPES[0];

  return (
    <section
      aria-labelledby="quick-transaction-heading"
      className="rounded-2xl border border-brand-100 bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="quick-transaction-heading" className="text-lg font-semibold text-slate-900">
            Quick Transaction
          </h2>
          <p className={`mt-1 max-w-prose text-sm text-slate-500 ${open ? "hidden sm:block" : ""}`}>
            Record what a customer just did — Cash In, Cash Out or Airtime — in a few taps.
            It stays on today&apos;s report automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setOpen((value) => !value);
            setSaved(null);
            setError("");
          }}
          aria-expanded={open}
          aria-controls="quick-transaction-panel"
          // Always openable: when the day is submitted or missing, the panel
          // shows the exact blocked reason instead of a dead disabled button.
          disabled={loading}
          className="btn btn-primary w-full justify-center gap-2 sm:w-auto"
        >
          {open ? <ChevronDown size={18} aria-hidden /> : <Plus size={18} aria-hidden />}
          {open ? "Hide panel" : "Quick Transaction"}
        </button>
      </div>

      {loading && (
        <div className="mt-4 space-y-2" aria-hidden>
          <div className="h-11 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-16 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-11 w-2/3 animate-pulse rounded-xl bg-slate-100" />
        </div>
      )}

      {!loading && loadError && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <AlertTriangle size={16} className="mt-0.5 flex-none" aria-hidden />
          <div>
            <p>{loadError}</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-1 font-semibold underline underline-offset-2"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {!loading && !loadError && day && !day.canRecord && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{day.blockedReason}</p>
          {day.needsStartOfDay && (
            <a
              href="#start-of-day"
              className="mt-1 inline-block font-semibold underline underline-offset-2"
            >
              Start your business day
            </a>
          )}
        </div>
      )}

      {open && day && (
        <div id="quick-transaction-panel" ref={panelRef} className="mt-5">
          {summary && summary.entryCount > 0 && (
            <dl className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-center sm:grid-cols-4">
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
                  Saved today
                </dt>
                <dd className="tnum text-sm font-bold text-slate-800">{summary.entryCount}</dd>
              </div>
            </dl>
          )}

          <fieldset disabled={!canRecord || saving} className="space-y-4">
            <legend className="sr-only">Transaction details</legend>

            <div>
              <p className="form-label" id="quick-type-label">
                What happened?
              </p>
              <div
                role="radiogroup"
                aria-labelledby="quick-type-label"
                className="mt-1 grid grid-cols-3 gap-2"
              >
                {TYPES.map((entry) => {
                  const Icon = entry.icon;
                  const active = type === entry.value;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        // The recipient name only belongs to Cash In. Clear the
                        // hidden value as soon as the agent changes type.
                        if (type === "cash_in" && entry.value !== "cash_in") setRecipientName("");
                        setType(entry.value);
                        setError("");
                        setSaved(null);
                        amountRef.current?.focus();
                      }}
                      className={`flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border-2 px-2 py-3 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                        active
                          ? "border-brand-600 bg-brand-50 text-brand-900"
                          : "border-slate-200 bg-white text-slate-700 hover:border-brand-300"
                      }`}
                    >
                      <Icon size={20} aria-hidden />
                      <span className="text-sm font-semibold leading-tight">{entry.label}</span>
                      <span className="hidden text-[11px] leading-tight text-slate-500 sm:block">
                        {entry.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="quick-customer-phone" className="form-label">
                Customer phone number
              </label>
              <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-brand-600">
                <Phone size={16} className="flex-none text-slate-400" aria-hidden />
                <input
                  id="quick-customer-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  maxLength={30}
                  required
                  placeholder="0244 123 456"
                  aria-describedby="quick-customer-phone-help"
                  value={customerPhone}
                  onChange={(event) => {
                    setCustomerPhone(event.target.value);
                    setError("");
                    setSaved(null);
                  }}
                  className="w-full !border-0 !bg-transparent !px-2 !py-3 !shadow-none focus:!ring-0"
                />
              </div>
              <p id="quick-customer-phone-help" className="mt-1 text-xs text-slate-500">
                The customer or recipient number. You can type 0244… or +233…
              </p>
            </div>

            {type === "cash_in" && (
              <div>
                <label htmlFor="quick-recipient-name" className="form-label">
                  Recipient name <span className="font-normal text-slate-500">(required)</span>
                </label>
                <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-brand-600">
                  <UserRound size={16} className="flex-none text-slate-400" aria-hidden />
                  <input
                    id="quick-recipient-name"
                    type="text"
                    autoComplete="off"
                    maxLength={120}
                    required
                    placeholder="e.g. Ama Mensah"
                    aria-describedby="quick-recipient-name-help"
                    value={recipientName}
                    onChange={(event) => {
                      setRecipientName(event.target.value);
                      setError("");
                      setSaved(null);
                    }}
                    className="w-full !border-0 !bg-transparent !px-2 !py-3 !shadow-none focus:!ring-0"
                  />
                </div>
                <p id="quick-recipient-name-help" className="mt-1 text-xs text-slate-500">
                  The name of the person receiving this Cash In. Saved exactly as entered for
                  the customer&apos;s record.
                </p>
              </div>
            )}

            <div>
              <p className="form-label" id="quick-network-label">
                Network
              </p>
              <div
                role="radiogroup"
                aria-labelledby="quick-network-label"
                className="mt-1 flex flex-wrap gap-2"
              >
                {NETWORKS.map((entry) => {
                  const active = network === entry.value;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setNetwork(entry.value)}
                      className={`min-h-[2.75rem] rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${
                        active
                          ? "border-brand-600 bg-brand-600 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:border-brand-400"
                      }`}
                    >
                      {entry.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="quick-amount" className="form-label">
                Amount
              </label>
              <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-brand-600">
                <span className="text-base font-semibold text-slate-500" aria-hidden>
                  GH₵
                </span>
                <input
                  id="quick-amount"
                  ref={amountRef}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  autoComplete="off"
                  placeholder="0.00"
                  value={amount}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    setError("");
                    setSaved(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleSave();
                    }
                  }}
                  aria-describedby="quick-amount-help"
                  className="amount-input !border-0 !bg-transparent !px-2 !py-3 text-2xl font-bold tnum !shadow-none focus:!ring-0"
                />
              </div>
              <p id="quick-amount-help" className="mt-1 text-xs text-slate-500">
                {selected.value === "cash_in"
                  ? "The cash the customer handed over."
                  : selected.value === "cash_out"
                    ? "The cash you handed to the customer."
                    : "The value of airtime the customer bought."}
              </p>
            </div>

            <div>
              <label htmlFor="quick-commission" className="form-label">
                Commission (optional)
              </label>
              <div className="mt-1 flex items-center rounded-xl border-2 border-slate-300 bg-white px-3 focus-within:border-brand-600">
                <span className="text-sm font-semibold text-slate-500" aria-hidden>
                  GH₵
                </span>
                <input
                  id="quick-commission"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  autoComplete="off"
                  placeholder="Leave blank if not known"
                  value={commissionAmount}
                  onChange={(event) => {
                    setCommissionAmount(event.target.value);
                    setError("");
                  }}
                  aria-describedby="quick-commission-help"
                  className="amount-input !border-0 !bg-transparent !px-2 !py-2.5 !shadow-none focus:!ring-0"
                />
              </div>
              <p id="quick-commission-help" className="mt-1 text-xs text-slate-500">
                Only if you already know it. Any other commission is added at End-of-Day.
              </p>
            </div>

            <div>
              <label htmlFor="quick-note-main" className="form-label">
                Note (optional)
              </label>
              <input
                id="quick-note-main"
                type="text"
                maxLength={300}
                autoComplete="off"
                placeholder="Anything you want to remember"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                className="mt-1 w-full"
              />
            </div>

            <details
              className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2"
              open={showMore}
              onToggle={(event) => setShowMore((event.target as HTMLDetailsElement).open)}
            >
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                More details (optional)
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="quick-reference" className="form-label">
                    Our reference
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      id="quick-reference"
                      type="text"
                      maxLength={64}
                      autoComplete="off"
                      value={reference}
                      onChange={(event) => setReference(event.target.value.toUpperCase())}
                      className="w-full font-mono text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setReference(newReference(day.businessDate))}
                      className="btn btn-secondary btn-sm whitespace-nowrap"
                    >
                      New
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Created for you. Change it only if your receipt shows a different one.
                  </p>
                </div>
                <div>
                  <label htmlFor="quick-provider-ref" className="form-label">
                    Provider reference
                  </label>
                  <input
                    id="quick-provider-ref"
                    type="text"
                    maxLength={64}
                    autoComplete="off"
                    placeholder="From the SMS, if you have it"
                    value={externalReference}
                    onChange={(event) => setExternalReference(event.target.value)}
                    className="mt-1 w-full"
                  />
                </div>
                <div>
                  <label htmlFor="quick-time" className="form-label">
                    Time
                  </label>
                  <input
                    id="quick-time"
                    type="datetime-local"
                    value={occurredAt}
                    onChange={(event) => setOccurredAt(event.target.value)}
                    className="mt-1 w-full"
                  />
                </div>
              </div>
            </details>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !canRecord}
                aria-busy={saving}
                className="btn btn-primary min-h-[3rem] flex-1 justify-center text-base"
              >
                {saving ? (
                  <>
                    <Loader2 size={18} className="animate-spin" aria-hidden /> Saving…
                  </>
                ) : (
                  `Save ${selected.label}`
                )}
              </button>
              {saved && (
                <button type="button" onClick={startNew} className="btn btn-secondary min-h-[3rem]">
                  Next customer
                </button>
              )}
            </div>
          </fieldset>

          <div aria-live="polite" className="mt-3 space-y-2">
            {error && (
              <p className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertTriangle size={16} className="mt-0.5 flex-none" aria-hidden />
                <span>{error}</span>
              </p>
            )}
            {saved && !error && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                <CheckCircle2 size={16} className="mt-0.5 flex-none" aria-hidden />
                <div>
                  <p className="font-semibold">
                    {saved.label} of <CediAmount amount={saved.amount} /> saved.
                  </p>
                  <p className="mt-0.5 text-emerald-800">
                    Reference <span className="font-mono font-semibold">{saved.reference}</span>. It
                    is on today&apos;s report. Enter the next customer or tap Next customer.
                  </p>
                </div>
              </div>
            )}
          </div>

          {day.recent.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Last saved today
              </p>
              <ul className="mt-1 divide-y divide-slate-100">
                {day.recent.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {entry.typeLabel} · {entry.networkLabel}
                      </p>
                      {entry.recipientName && (
                        <p className="truncate text-xs font-medium text-slate-700">
                          {entry.recipientName}
                        </p>
                      )}
                      <p className="truncate text-[11px] text-slate-500">
                        {entry.customerPhone ? formatPhone(entry.customerPhone) : "Phone not recorded"}
                      </p>
                      <p className="truncate font-mono text-[11px] text-slate-500">
                        {entry.reference}
                      </p>
                    </div>
                    <span className="tnum text-sm font-semibold text-slate-900">
                      <CediAmount amount={entry.amount} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
