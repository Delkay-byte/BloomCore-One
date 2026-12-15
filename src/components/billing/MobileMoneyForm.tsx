"use client";

import { useState } from "react";
import { Loader2, ShieldCheck, Smartphone } from "lucide-react";
import {
  GHANA_MOMO_NETWORKS,
  isGhanaMomoNetwork,
  momoLocalNumber,
  type GhanaMomoNetwork,
} from "@/lib/payments/ghana-momo";

/**
 * Mobile money form: wallet number, network and the amount already agreed.
 *
 * This form is only mounted while Mobile Money is the chosen payment method.
 * The network is a compact selector inside this form, not a top-level payment
 * method, and it is never inferred from the phone number: the customer states
 * the network explicitly because Paystack's direct charge requires it.
 *
 * The amount is shown, never editable. No PIN, OTP, voucher or card detail is
 * collected here; the customer approves the charge on their own phone, and the
 * subscription is activated only after the server verifies the payment.
 */
export default function MobileMoneyForm({
  planName,
  amountLabel,
  pending = false,
  disabled = false,
  error = null,
  initialPhone = "",
  initialNetwork,
  onDraftChange,
  onConfirm,
}: {
  planName: string;
  amountLabel: string;
  pending?: boolean;
  disabled?: boolean;
  error?: string | null;
  initialPhone?: string;
  initialNetwork?: GhanaMomoNetwork;
  /** Lets the parent keep the draft when the customer switches to Card and back. */
  onDraftChange?: (draft: { phone: string; network: GhanaMomoNetwork | "" }) => void;
  onConfirm: (input: { phone: string; network: GhanaMomoNetwork }) => void;
}) {
  const [network, setNetwork] = useState<GhanaMomoNetwork | "">(
    initialNetwork && isGhanaMomoNetwork(initialNetwork) ? initialNetwork : ""
  );
  const [phone, setPhone] = useState(initialPhone);
  const [localError, setLocalError] = useState<string | null>(null);
  const busy = pending || disabled;

  function submit() {
    if (busy) return;
    if (!momoLocalNumber(phone)) {
      setLocalError(
        "Enter the Ghana mobile money number that should receive the prompt, for example 055 123 4987."
      );
      return;
    }
    if (!network) {
      setLocalError("Choose the mobile money network for this number.");
      return;
    }
    setLocalError(null);
    onConfirm({ phone, network });
  }

  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-labelledby="momo-heading"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p id="momo-heading" className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
          <Smartphone size={15} aria-hidden /> Pay with Mobile Money
        </p>
        <p className="text-sm text-slate-700">
          {planName} · <strong>{amountLabel}</strong>
        </p>
      </div>

      <label className="mt-3 block text-sm">
        <span className="font-medium text-slate-900">Mobile Money number</span>
        <input
          className="input mt-1 w-full"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="055 123 4987"
          value={phone}
          onChange={(event) => {
            const next = event.target.value.slice(0, 20);
            setPhone(next);
            onDraftChange?.({ phone: next, network });
          }}
          disabled={busy}
          aria-invalid={localError || error ? true : undefined}
          aria-describedby="momo-phone-hint"
        />
      </label>
      <p id="momo-phone-hint" className="mt-1 text-xs text-slate-600">
        Any Ghana number that can receive the prompt works. It does not have to be the number you
        sign in with. Local (055…) and international (+233…) forms are both accepted.
      </p>

      <label className="mt-3 block text-sm sm:max-w-xs">
        <span className="font-medium text-slate-900">Network</span>
        <select
          className="input mt-1 w-full"
          value={network}
          onChange={(event) => {
            const next = isGhanaMomoNetwork(event.target.value) ? event.target.value : "";
            setNetwork(next);
            onDraftChange?.({ phone, network: next });
          }}
          disabled={busy}
          aria-invalid={localError || error ? true : undefined}
          aria-describedby="momo-network-hint"
        >
          <option value="">Select network</option>
          {GHANA_MOMO_NETWORKS.map((row) => (
            <option key={row.code} value={row.code}>
              {row.label}
            </option>
          ))}
        </select>
      </label>
      <p id="momo-network-hint" className="mt-1 text-xs text-slate-600">
        Choose the network that owns this number. MaaCash never guesses it from the number.
      </p>

      {(localError || error) && (
        <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {localError ?? error}
        </p>
      )}

      <button
        type="submit"
        className="btn btn-primary mt-3 w-full sm:w-auto"
        disabled={busy}
        aria-busy={pending}
      >
        {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Smartphone size={15} aria-hidden />}
        {pending ? "Sending the request…" : `Send payment request · ${amountLabel}`}
      </button>

      <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-600">
        <ShieldCheck size={13} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden />
        You approve on your phone. MaaCash never asks for your wallet PIN, an OTP or a voucher code,
        and your subscription starts only after the payment is confirmed.
      </p>
    </form>
  );
}