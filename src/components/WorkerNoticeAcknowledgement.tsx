"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { acknowledgeOnboardingNotice } from "@/lib/actions/onboarding-notice.actions";

/**
 * Explicit, version-bound acknowledgement. Checking the box is the agent's own
 * act; it is never inferred from opening the page. The server re-resolves the
 * effective version before recording it.
 */
export default function WorkerNoticeAcknowledgement({
  version,
  acknowledged,
}: {
  version: string;
  acknowledged: boolean;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (acknowledged) {
    return (
      <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        This version is acknowledged. If the notice is replaced, the new version will
        require a fresh acknowledgement.
      </p>
    );
  }

  async function submit() {
    setBusy(true);
    setError("");
    const result = await acknowledgeOnboardingNotice({ version, confirmed });
    setBusy(false);
    if (!result.success) {
      setError(result.error ?? "The acknowledgement could not be recorded.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-900">Acknowledge this version</p>
      <label className="mt-2 flex items-start gap-2 text-xs text-amber-900">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-0.5"
        />
        <span>
          I have read and received version {version} of this notice. I understand that
          this acknowledgement is not consent to processing.
        </span>
      </label>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      <button
        type="button"
        onClick={submit}
        disabled={!confirmed || busy}
        className="btn btn-primary btn-sm mt-3 disabled:opacity-50"
      >
        {busy ? "Recording…" : "Record acknowledgement"}
      </button>
    </div>
  );
}
