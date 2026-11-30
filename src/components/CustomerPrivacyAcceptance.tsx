"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { acceptCustomerPrivacyNotice } from "@/lib/actions/agreement-notice.actions";

/**
 * Customer acknowledgement of the published privacy notice. The server
 * re-resolves the customer, the current version and the published document
 * hash; this component only supplies the explicit confirmation.
 */
export default function CustomerPrivacyAcceptance({
  version,
  accepted,
}: {
  version: string;
  accepted: boolean;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (accepted) {
    return (
      <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        You have confirmed receipt of version {version}. If the notice is replaced,
        the new version will require a fresh confirmation.
      </p>
    );
  }

  async function submit() {
    setBusy(true);
    setError("");
    const result = await acceptCustomerPrivacyNotice({ version, confirmed });
    setBusy(false);
    if (!result.success) {
      setError(result.error ?? "The confirmation could not be recorded.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-900">Confirm receipt</p>
      <label className="mt-2 flex items-start gap-2 text-xs text-amber-900">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-0.5"
        />
        <span>
          I have received and read version {version} of the MaaCash Customer Privacy
          Notice. I understand that this confirmation is not consent to processing.
        </span>
      </label>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      <button
        type="button"
        onClick={submit}
        disabled={!confirmed || busy}
        className="btn btn-primary btn-sm mt-3 disabled:opacity-50"
      >
        {busy ? "Recording…" : "Confirm receipt"}
      </button>
    </div>
  );
}
