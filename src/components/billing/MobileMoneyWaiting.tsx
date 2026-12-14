"use client";

import { AlertTriangle, Loader2, RefreshCw, Smartphone } from "lucide-react";

/**
 * Waiting screen after a mobile money charge was initiated.
 *
 * The screen never claims the payment succeeded. It shows only what the server
 * reported, repeats the provider's own instruction text when there is one, and
 * warns against approving a second payment while this one is open.
 */
export default function MobileMoneyWaiting({
  planName,
  amountLabel,
  networkLabel,
  maskedPhone,
  reference,
  statusMessage,
  displayText,
  checking = false,
  retryAllowed = false,
  onCheck,
  onRetry,
}: {
  planName: string;
  amountLabel: string;
  networkLabel: string;
  maskedPhone: string | null;
  reference: string;
  statusMessage: string;
  displayText?: string | null;
  checking?: boolean;
  retryAllowed?: boolean;
  onCheck: () => void;
  onRetry?: () => void;
}) {
  return (
    <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4" role="status" aria-live="polite">
      <p className="flex items-start gap-2 text-sm font-semibold text-amber-950">
        <Smartphone size={16} className="mt-0.5 shrink-0" aria-hidden />
        Payment request sent to your phone. Please check your Mobile Money phone and approve the
        payment.
      </p>

      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
          <dt className="text-slate-600">Package</dt>
          <dd className="font-medium text-slate-900">{planName}</dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
          <dt className="text-slate-600">Amount</dt>
          <dd className="font-medium text-slate-900">{amountLabel}</dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
          <dt className="text-slate-600">Network</dt>
          <dd className="font-medium text-slate-900">{networkLabel}</dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-white/70 px-3 py-2">
          <dt className="text-slate-600">Number</dt>
          <dd className="font-medium text-slate-900">{maskedPhone ?? "The number you entered"}</dd>
        </div>
        <div className="flex justify-between gap-3 rounded-lg bg-white/70 px-3 py-2 sm:col-span-2">
          <dt className="text-slate-600">Reference</dt>
          <dd className="break-all font-mono text-xs text-slate-900">{reference}</dd>
        </div>
      </dl>

      <p className="mt-3 text-sm text-slate-800">{statusMessage}</p>
      {displayText && <p className="mt-1 text-xs text-slate-600">{displayText}</p>}

      <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-950">
        <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden />
        Do not approve a second payment while this request is open. If you are unsure, check the
        status first. Some networks ask for a code on your phone: complete that on the phone, because
        MaaCash never asks you for it.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onCheck}
          disabled={checking}
          aria-busy={checking}
        >
          {checking ? (
            <Loader2 size={14} className="animate-spin" aria-hidden />
          ) : (
            <RefreshCw size={14} aria-hidden />
          )}
          Check payment status
        </button>
        {retryAllowed && onRetry && (
          <button type="button" className="text-xs font-medium text-brand-700 underline" onClick={onRetry}>
            The request failed — send a new one
          </button>
        )}
      </div>
    </div>
  );
}
