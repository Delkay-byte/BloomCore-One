"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { WorkspaceTrialOverview } from "@/lib/billing/workspace-trial";
import { startTrialAction } from "@/lib/actions/workspace-trial.actions";

function cedi(amount: number): string {
  return `GH₵${amount.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Billing-page trial card.
 *
 * The server sends only display data. Starting a trial sends one package code;
 * the server decides the tenant, account, start, expiry and status.
 */
export default function WorkspaceTrialCard({ overview }: { overview: WorkspaceTrialOverview }) {
  const router = useRouter();
  const [planCode, setPlanCode] = useState(overview.defaultPlanCode ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selected = overview.plans.find((plan) => plan.code === planCode);
  const active = overview.status === "active";

  async function start() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await startTrialAction(planCode);
      if (!result.success) setError(result.error ?? "The trial could not be started.");
      else {
        setNotice("Your 14-day trial is active. The package limits are now in effect.");
        router.refresh();
      }
    } finally { setBusy(false); }
  }

  return (
    <section className="card bg-white p-5" aria-labelledby="workspace-trial-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="workspace-trial-heading" className="text-base font-semibold text-slate-900">
            {active
              ? `${overview.trial?.planName ?? "MaaCash"} free trial`
              : overview.status === "expired"
                ? "Your free trial has ended"
                : overview.status === "converted"
                  ? "Trial converted to a paid package"
                  : "Try MaaCash free for 14 days"}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {active
              ? `${overview.daysRemaining} day${overview.daysRemaining === 1 ? "" : "s"} remaining. Ends ${overview.expiresAtLabel} (Africa/Accra).`
              : overview.status === "expired"
                ? "Your records are still available. New money operations need an active package."
                : overview.status === "converted"
                  ? "Your paid package now governs access. No trial reminder will be sent again."
                  : "Choose a package, use its normal limits for 14 days, and pay nothing now. No payment card is required."}
          </p>
        </div>
        <a href="/admin/billing" className="text-sm font-medium text-indigo-700 hover:text-indigo-900">
          Billing &amp; Plan
        </a>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}

      {active ? (
        <div className="mt-4 rounded-lg border border-indigo-100 bg-indigo-50/60 p-3 text-sm text-indigo-950">
          <p className="font-medium">What happens next</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs">
            <li>Choose any package before the end date to keep operating without interruption.</li>
            <li>At the end, you can still sign in, view history and reports, and open Billing.</li>
            <li>New money operations pause until a package is active. Nothing is deleted.</li>
          </ul>
        </div>
      ) : overview.eligible ? (
        <div className="mt-4 space-y-3">
          <div>
            <label className="form-label" htmlFor="trial-package">Package for your trial</label>
            <select id="trial-package" className="w-full" value={planCode} onChange={(event) => setPlanCode(event.target.value)} disabled={busy}>
              {overview.plans.map((plan) => (
                <option key={plan.code} value={plan.code}>{plan.name} · {cedi(plan.price)} / {plan.billingInterval}</option>
              ))}
            </select>
          </div>
          {selected && (
            <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700 sm:grid-cols-4">
              <div><dt className="text-slate-500">Duration</dt><dd className="font-medium">14 days</dd></div>
              <div><dt className="text-slate-500">Locations</dt><dd className="font-medium">{selected.locationLimit ?? "Unlimited"}</dd></div>
              <div><dt className="text-slate-500">Staff</dt><dd className="font-medium">{selected.staffLimit ?? "Unlimited"}</dd></div>
              <div><dt className="text-slate-500">Zeli requests</dt><dd className="font-medium">{selected.usageAllowance ?? "Package default"}</dd></div>
            </dl>
          )}
          <p className="text-xs text-slate-500">
            The trial starts now and ends exactly 14 × 24 hours later. The exact end date and time
            are recorded on the server and shown here after activation. No payment card is required.
          </p>
          <button type="button" className="btn btn-primary" onClick={start} disabled={busy || !planCode}>
            {busy ? "Starting…" : "Start my 14-day trial"}
          </button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-slate-500">
          {overview.eligibilityReason ?? "This business is not eligible for a new trial."}{" "}
          <a href="/admin/billing" className="font-medium text-indigo-700 hover:text-indigo-900">Choose a package</a>
        </p>
      )}
    </section>
  );
}
