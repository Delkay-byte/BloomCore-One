"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { recordManualSubscriptionPaymentAction } from "@/lib/actions/platform-manual-payments.actions";
import type { ManualPaymentOptions } from "@/lib/actions/platform-manual-payments.actions";
import { CONFIRMATION_BASES, MANUAL_PAYMENT_METHODS } from "@/lib/billing/manual-payments";

type PlanOption = ManualPaymentOptions["plans"][number];
type TenantOption = ManualPaymentOptions["tenants"][number];

function ghs(value: number) {
  return `GH₵${value.toLocaleString("en-GH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function day(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    : "—";
}

/**
 * Operator record of a payment that did not pass through the payment provider.
 *
 * The form deliberately cannot invent a payment date or a reference: each one
 * is either supplied or explicitly marked unavailable, and the activation
 * summary states that an owner-attested record is not a provider receipt.
 */
export default function RecordManualPaymentForm({
  plans,
  tenants,
}: {
  plans: PlanOption[];
  tenants: TenantOption[];
}) {
  const router = useRouter();
  const [tenantId, setTenantId] = useState(tenants[0]?.tenantId ?? "");
  const [planCode, setPlanCode] = useState("");
  const [method, setMethod] = useState("");
  const [dateUnknown, setDateUnknown] = useState(true);
  const [paymentDate, setPaymentDate] = useState("");
  const [reference, setReference] = useState("");
  const [referenceUnavailable, setReferenceUnavailable] = useState(true);
  const [evidence, setEvidence] = useState("");
  const [note, setNote] = useState("");
  const [basis, setBasis] = useState<string>("owner_attested");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [overrideGrant, setOverrideGrant] = useState(false);
  const [overrideLimit, setOverrideLimit] = useState("");
  const [overrideScope, setOverrideScope] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const tenant = useMemo(() => tenants.find((row) => row.tenantId === tenantId) ?? null, [tenants, tenantId]);
  const plan = useMemo(() => plans.find((row) => row.code === planCode) ?? null, [plans, planCode]);
  const typedMatches = Boolean(tenant && typed.trim().toUpperCase() === tenant.code.toUpperCase());

  function resetForm() {
    setConfirming(false);
    setRequestId(crypto.randomUUID());
    setTyped("");
    setReason("");
    setNote("");
    setEvidence("");
    setReference("");
    setReferenceUnavailable(true);
    setPaymentDate("");
    setDateUnknown(true);
    setMethod("");
    setOverrideGrant(false);
    setOverrideLimit("");
    setOverrideScope("");
    setOverrideReason("");
  }

  async function submit() {
    if (!tenant || !plan) {
      setError("Choose a business and a package.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await recordManualSubscriptionPaymentAction({
        tenantId: tenant.tenantId,
        tenantCode: tenant.code,
        planCode: plan.code,
        method: method || undefined,
        paymentDate: dateUnknown ? undefined : paymentDate,
        paymentDateUnknown: dateUnknown,
        reference: referenceUnavailable ? undefined : reference,
        referenceUnavailable,
        evidence: evidence || undefined,
        note: note || undefined,
        confirmationBasis: basis,
        reason,
        typedConfirmation: typed,
        requestId,
        override: overrideGrant
          ? { grant: true, grantedLimit: Number(overrideLimit), scope: overrideScope, reason: overrideReason }
          : undefined,
      });
      if (!result.ok) {
        setError(result.error ?? "The payment could not be recorded.");
        return;
      }
      setSuccess(
        `${tenant.name} is active on ${plan.name} from ${day(result.periodStart ?? null)} to ${day(result.periodEnd ?? null)}. ${
          result.overrideGranted ? "The location exception was recorded for this term. " : ""
        }The payment record is available in the audit trail.`
      );
      resetForm();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const baseLimit = plan?.locationLimit ?? null;
  const exceedsBase = Boolean(tenant && baseLimit !== null && tenant.activeLocations > baseLimit);
  const suggestedLimit = exceedsBase && tenant ? String(tenant.activeLocations) : "";

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-base font-semibold text-slate-900">Record a manual (offline) payment</h2>
      <p className="mt-1 text-sm text-slate-600">
        For money received outside the payment provider. Recording it activates the package in one step and writes a
        permanent audit record. It never calls Paystack and never edits an existing period end.
      </p>

      {tenants.length === 0 || plans.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">No business or package is available for a manual payment.</p>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="text-slate-700">Business</span>
              <select
                className="input mt-1 w-full"
                value={tenantId}
                onChange={(event) => {
                  setTenantId(event.target.value);
                  setConfirming(false);
                }}
              >
                {tenants.map((row) => (
                  <option key={row.tenantId} value={row.tenantId}>
                    {row.code} — {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-slate-700">Package</span>
              <select
                className="input mt-1 w-full"
                value={planCode}
                onChange={(event) => {
                  setPlanCode(event.target.value);
                  setConfirming(false);
                }}
              >
                <option value="">Choose a package</option>
                {plans.map((row) => (
                  <option key={row.code} value={row.code}>
                    {row.name} · {ghs(row.price)} / {row.billingInterval}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {tenant && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <p>
                <strong>{tenant.name}</strong> · {tenant.code} · {tenant.status} · {tenant.activeLocations} active
                location{tenant.activeLocations === 1 ? "" : "s"}
              </p>
              <p className="mt-1">
                Subscription:{" "}
                {tenant.current
                  ? `${tenant.current.planName} (${tenant.current.billingTerm}) active to ${day(tenant.current.periodEnd)}`
                  : "none"}
                {tenant.pending ? ` · pending payment: ${tenant.pending.planName}` : ""}
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="text-slate-700">Amount</span>
              <input className="input mt-1 w-full" readOnly value={plan ? ghs(plan.price) : "Choose a package"} />
              <span className="mt-1 block text-xs text-slate-500">
                Always the published package price. A manual payment cannot override the price.
              </span>
            </label>
            <label className="text-sm">
              <span className="text-slate-700">Payment method</span>
              <select className="input mt-1 w-full" value={method} onChange={(event) => setMethod(event.target.value)}>
                <option value="">Not recorded</option>
                {MANUAL_PAYMENT_METHODS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="text-sm">
              <span className="text-slate-700">Payment date</span>
              <label className="mt-2 flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={dateUnknown}
                  onChange={(event) => setDateUnknown(event.target.checked)}
                />
                <span>Payment date is unavailable</span>
              </label>
              <input
                type="date"
                className="input mt-2 w-full"
                disabled={dateUnknown}
                value={paymentDate}
                onChange={(event) => setPaymentDate(event.target.value)}
              />
              <span className="mt-1 block text-xs text-slate-500">
                When unavailable, the record keeps the date as unknown and the period starts at activation.
              </span>
            </div>
            <div className="text-sm">
              <span className="text-slate-700">External reference</span>
              <label className="mt-2 flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={referenceUnavailable}
                  onChange={(event) => setReferenceUnavailable(event.target.checked)}
                />
                <span>Reference was not supplied</span>
              </label>
              <input
                className="input mt-2 w-full"
                disabled={referenceUnavailable}
                value={reference}
                placeholder="Bank narrative, receipt number, cheque number…"
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
          </div>

          <label className="block text-sm">
            <span className="text-slate-700">Confirmation basis</span>
            <select className="input mt-1 w-full" value={basis} onChange={(event) => setBasis(event.target.value)}>
              {CONFIRMATION_BASES.map((entry) => (
                <option key={entry.value} value={entry.value}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="text-slate-700">Reason for this record (required)</span>
            <textarea
              className="input mt-1 w-full"
              rows={3}
              value={reason}
              placeholder="Why this payment is being recorded, and what supports it."
              onChange={(event) => setReason(event.target.value)}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="text-slate-700">Evidence on file (optional)</span>
              <input
                className="input mt-1 w-full"
                value={evidence}
                placeholder="e.g. Owner email dated 30 Nov, bank statement line"
                onChange={(event) => setEvidence(event.target.value)}
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-700">Internal note (optional)</span>
              <input className="input mt-1 w-full" value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </div>

          {plan && baseLimit !== null && (
            <fieldset className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-amber-800">
                Tenant-specific location exception (optional)
              </legend>
              <p className="text-xs text-amber-900">
                {plan.name} allows {baseLimit} active location{baseLimit === 1 ? "" : "s"}. An exception applies to this
                business for this subscription term only, and the published package limit is unchanged.
                {exceedsBase
                  ? ` This business already has ${tenant?.activeLocations} active locations, which exceeds the package limit.`
                  : ""}
              </p>
              <label className="mt-2 flex items-center gap-2 text-xs text-amber-900">
                <input
                  type="checkbox"
                  checked={overrideGrant}
                  onChange={(event) => setOverrideGrant(event.target.checked)}
                />
                <span>Grant a location allowance for this term</span>
              </label>
              {overrideGrant && (
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label className="text-xs">
                    <span className="text-amber-900">Allowance</span>
                    <input
                      type="number"
                      min={baseLimit + 1}
                      className="input mt-1 w-full"
                      placeholder={suggestedLimit || String(baseLimit + 1)}
                      value={overrideLimit}
                      onChange={(event) => setOverrideLimit(event.target.value)}
                    />
                  </label>
                  <label className="text-xs">
                    <span className="text-amber-900">Scope</span>
                    <input
                      className="input mt-1 w-full"
                      placeholder="e.g. the six existing locations"
                      value={overrideScope}
                      onChange={(event) => setOverrideScope(event.target.value)}
                    />
                  </label>
                  <label className="text-xs">
                    <span className="text-amber-900">Approval reason</span>
                    <input
                      className="input mt-1 w-full"
                      placeholder="Owner authorisation"
                      value={overrideReason}
                      onChange={(event) => setOverrideReason(event.target.value)}
                    />
                  </label>
                </div>
              )}
            </fieldset>
          )}

          {error && <p className="text-sm text-red-700">{error}</p>}
          {success && <p className="text-sm text-emerald-700">{success}</p>}

          {!confirming ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!tenant || !plan || reason.trim().length < 10}
              onClick={() => {
                setError(null);
                setSuccess(null);
                setConfirming(true);
              }}
            >
              Review activation
            </button>
          ) : (
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-4 text-sm">
              <p className="font-semibold text-slate-900">Confirm this manual activation</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">
                <li>
                  {tenant?.name} · {tenant?.code}
                </li>
                <li>
                  {plan?.name} · {plan ? ghs(plan.price) : ""} · {plan?.billingTerm} term
                </li>
                <li>
                  Payment date:{" "}
                  {dateUnknown ? "unavailable — recorded as unknown" : paymentDate || "not supplied"}
                </li>
                <li>Reference: {referenceUnavailable ? "not supplied" : reference || "missing"}</li>
                <li>Confirmation basis: {CONFIRMATION_BASES.find((entry) => entry.value === basis)?.label}</li>
                <li>
                  Period: starts at activation now, ends one {plan?.billingInterval === "year" ? "calendar year" : "month"}{" "}
                  later.
                </li>
                {overrideGrant && (
                  <li>
                    Location allowance {overrideLimit || suggestedLimit} for this term only (package limit {baseLimit}).
                  </li>
                )}
              </ul>
              <p className="mt-2 text-xs text-slate-600">
                This records an owner-attested payment, not a provider receipt. Type the business code{" "}
                <strong>{tenant?.code}</strong> to confirm.
              </p>
              <input
                className="input mt-2 w-full sm:w-64"
                value={typed}
                placeholder={tenant?.code}
                onChange={(event) => setTyped(event.target.value)}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !typedMatches}
                  onClick={submit}
                >
                  {busy ? "Recording…" : "Record payment and activate"}
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(false)}>
                  Back
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
