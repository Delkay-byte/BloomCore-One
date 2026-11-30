"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelPendingSubscriptionAction } from "@/lib/actions/platform-manual-payments.actions";

/**
 * Retire a stale, unpaid checkout. This never deletes the row and never
 * touches a confirmed payment: only a pending attempt can be cancelled.
 */
export default function CancelPendingPayment({
  subscriptionId,
  tenantCode,
  planName,
}: {
  subscriptionId: string;
  tenantCode: string;
  planName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await cancelPendingSubscriptionAction({
        subscriptionId,
        tenantCode,
        reason,
        typedConfirmation: typed,
      });
      if (!result.ok) {
        setError(result.error ?? "The payment could not be cancelled.");
        return;
      }
      setOpen(false);
      setReason("");
      setTyped("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="text-xs text-red-700 underline" onClick={() => setOpen(true)}>
        Cancel this pending payment
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
      <p>
        Cancel the pending {planName} payment. The attempt is kept for history; no confirmed payment is affected.
      </p>
      <input
        className="input mt-2 w-full"
        placeholder="Reason (required)"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <input
        className="input mt-2 w-full sm:w-56"
        placeholder={`Type ${tenantCode} to confirm`}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {error && <p className="mt-2 text-red-800">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || typed.trim().toUpperCase() !== tenantCode.toUpperCase() || reason.trim().length < 10}
          onClick={submit}
        >
          {busy ? "Cancelling…" : "Cancel pending payment"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
          Back
        </button>
      </div>
    </div>
  );
}
