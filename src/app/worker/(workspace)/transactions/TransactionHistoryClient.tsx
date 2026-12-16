"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, Loader2, Receipt, Search, X } from "lucide-react";
import BackLink from "@/components/nav/BackLink";
import CediAmount from "@/components/CediAmount";
import { formatPhone } from "@/lib/customer-phone";
import {
  getMyTransactionDetail,
  listMyTransactions,
  type AgentTransactionDetail,
  type AgentTransactionListItem,
} from "@/lib/actions/transaction-history.actions";

const TYPES = [
  { value: "", label: "All types" },
  { value: "cash_in", label: "Cash In" },
  { value: "cash_out", label: "Cash Out" },
  { value: "airtime_sale", label: "Airtime Sale" },
];

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TransactionHistoryClient() {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [applied, setApplied] = useState({ query: "", type: "", fromDate: "", toDate: "" });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [transactions, setTransactions] = useState<AgentTransactionListItem[]>([]);
  const [total, setTotal] = useState(0);

  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detail, setDetail] = useState<AgentTransactionDetail | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async (filters: typeof applied) => {
    setLoading(true);
    setError("");
    try {
      const result = await listMyTransactions(filters);
      setTransactions(result?.transactions ?? []);
      setTotal(result?.total ?? 0);
    } catch {
      setError("Transaction history could not be loaded. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(applied);
  }, [applied, load]);

  async function openDetail(id: string) {
    setOpenId(id);
    setDetail(null);
    setDetailError("");
    setDetailLoading(true);
    try {
      const loaded = await getMyTransactionDetail(id);
      if (!loaded) {
        setDetailError("That transaction could not be found.");
        return;
      }
      setDetail(loaded);
    } catch {
      setDetailError("The transaction details could not be loaded. Try again.");
    } finally {
      setDetailLoading(false);
    }
  }

  function applyFilters(event: React.FormEvent) {
    event.preventDefault();
    setApplied({ query: query.trim(), type, fromDate, toDate });
  }

  function clearFilters() {
    setQuery("");
    setType("");
    setFromDate("");
    setToDate("");
    setApplied({ query: "", type: "", fromDate: "", toDate: "" });
  }

  return (
    <div className="space-y-4">
      <BackLink href="/worker/dashboard" label="Back" />

      <header className="rounded-2xl bg-brand-900 px-5 py-5 text-white shadow-sm sm:px-6">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-300">
          Read-only records
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Transaction History</h1>
        <p className="mt-1 text-sm text-brand-100">
          Find a customer transaction by phone number or reference. Saved transactions cannot be
          edited or deleted here.
        </p>
      </header>

      <form
        onSubmit={applyFilters}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
        aria-label="Filter transactions"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="history-query" className="form-label">
              Search recipient name, phone number or reference
            </label>
            <div className="mt-1 flex items-center rounded-xl border border-slate-300 bg-white px-3 focus-within:border-brand-600">
              <Search size={16} className="flex-none text-slate-400" aria-hidden />
              <input
                id="history-query"
                type="search"
                autoComplete="off"
                placeholder="Ama Mensah, 0244 123 456 or QT-…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="w-full !border-0 !bg-transparent !px-2 !py-2.5 !shadow-none focus:!ring-0"
              />
            </div>
          </div>
          <div>
            <label htmlFor="history-type" className="form-label">
              Transaction type
            </label>
            <select
              id="history-type"
              value={type}
              onChange={(event) => setType(event.target.value)}
              className="mt-1 w-full"
            >
              {TYPES.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="history-from" className="form-label">
                From date
              </label>
              <input
                id="history-from"
                type="date"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
                className="mt-1 w-full"
              />
            </div>
            <div>
              <label htmlFor="history-to" className="form-label">
                To date
              </label>
              <input
                id="history-to"
                type="date"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
                className="mt-1 w-full"
              />
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary btn-sm">
            Search
          </button>
          <button type="button" onClick={clearFilters} className="btn btn-secondary btn-sm">
            Clear
          </button>
        </div>
      </form>

      {loading && (
        <div className="space-y-2" role="status" aria-label="Loading transactions">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-20 animate-pulse rounded-2xl bg-slate-100" aria-hidden />
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load(applied)}
            className="font-semibold underline underline-offset-2"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              Your saved transactions
            </h2>
            <p className="text-xs text-slate-500">
              {total} found{total > transactions.length ? ` · showing ${transactions.length}` : ""}
            </p>
          </div>

          {transactions.length === 0 ? (
            <p className="mt-4 flex items-center gap-2 rounded-xl border border-dashed border-slate-200 px-3 py-6 text-sm text-slate-500">
              <Receipt size={16} aria-hidden />
              No transactions match your search.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {transactions.map((entry) => (
                <li key={entry.id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        {entry.typeLabel} · {entry.networkLabel}
                      </p>
                      {entry.recipientName ? (
                        <p className="mt-0.5 text-sm font-semibold text-slate-900">
                          {entry.recipientName}
                        </p>
                      ) : entry.type === "cash_in" ? (
                        <p className="mt-0.5 text-xs italic text-slate-500">
                          Recipient name not recorded (historical entry)
                        </p>
                      ) : null}
                      <p className="mt-0.5 text-sm text-slate-700">
                        {entry.customerPhone
                          ? formatPhone(entry.customerPhone)
                          : "Phone not recorded (historical entry)"}
                      </p>
                      <p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">
                        {entry.reference}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {formatDateTime(entry.occurredAt)} · {entry.locationName}
                        {entry.status !== "recorded" ? ` · ${entry.status}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <span className="tnum text-base font-bold text-slate-900">
                        <CediAmount amount={entry.amount} />
                      </span>
                      {entry.commissionAmount > 0 && (
                        <span className="tnum text-xs text-emerald-700">
                          Commission <CediAmount amount={entry.commissionAmount} />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void openDetail(entry.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                      >
                        <Eye size={13} aria-hidden /> View details
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {openId && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="transaction-detail-heading"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
            <div className="mb-3">
              <BackLink
                href="/worker/transactions"
                label="Back to History"
                onBack={() => setOpenId(null)}
              />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-brand-700">
                  Read-only transaction
                </p>
                <h2 id="transaction-detail-heading" className="text-lg font-bold text-slate-900">
                  Transaction details
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpenId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Close transaction details"
              >
                <X size={18} aria-hidden />
              </button>
            </div>

            {detailLoading && (
              <p className="mt-4 flex items-center gap-2 text-sm text-slate-600">
                <Loader2 size={15} className="animate-spin" aria-hidden /> Loading details…
              </p>
            )}
            {detailError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <p>{detailError}</p>
                <button
                  type="button"
                  onClick={() => void openDetail(openId)}
                  className="mt-1 font-semibold underline underline-offset-2"
                >
                  Try again
                </button>
              </div>
            )}
            {detail && (
              <>
                <dl className="mt-4 space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-sm">
                  <DetailRow label="Customer phone number">
                    {detail.customerPhone
                      ? formatPhone(detail.customerPhone)
                      : "Not recorded (historical entry)"}
                  </DetailRow>
                  {detail.customerPhoneRaw && detail.customerPhoneRaw !== detail.customerPhone && (
                    <DetailRow label="Phone entered as">{detail.customerPhoneRaw}</DetailRow>
                  )}
                  {detail.type === "cash_in" && (
                    <DetailRow label="Recipient name">
                      {detail.recipientName || "Not recorded (historical entry)"}
                    </DetailRow>
                  )}
                  <DetailRow label="Transaction reference">
                    <span className="break-all font-mono">{detail.reference}</span>
                  </DetailRow>
                  <DetailRow label="Transaction type">{detail.typeLabel}</DetailRow>
                  <DetailRow label="Amount">
                    <CediAmount amount={detail.amount} />
                  </DetailRow>
                  <DetailRow label="Network">{detail.networkLabel}</DetailRow>
                  <DetailRow label="Commission at entry">
                    <CediAmount amount={detail.commissionAmount} />
                  </DetailRow>
                  <DetailRow label="Note">{detail.note || "—"}</DetailRow>
                  <DetailRow label="Date and time">
                    {formatDateTime(detail.occurredAt)}
                  </DetailRow>
                  <DetailRow label="Business date">{detail.businessDate}</DetailRow>
                  <DetailRow label="Recorded by">
                    {detail.recordedByName || "Agent"}
                  </DetailRow>
                  <DetailRow label="Location">
                    {detail.locationName}
                    {detail.locationCode ? ` (${detail.locationCode})` : ""}
                  </DetailRow>
                  <DetailRow label="Status">{detail.status}</DetailRow>
                </dl>

                {detail.linkedHistory.length > 1 && (
                  <div className="mt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Correction history
                    </p>
                    <ul className="mt-1.5 space-y-1.5">
                      {detail.linkedHistory.map((item) => (
                        <li
                          key={item.id}
                          className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600"
                        >
                          <span className="font-mono">{item.reference}</span> · {item.typeLabel} ·{" "}
                          <CediAmount amount={item.amount} /> · {item.status} ·{" "}
                          {formatDateTime(item.createdAt)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  This record is permanent and read-only. If a correction is needed, ask your
                  administrator to create an audited correction or reversal linked to this
                  transaction.
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-slate-900">{children}</dd>
    </div>
  );
}
