"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import PasswordInput from "@/components/PasswordInput";
import Notice from "@/components/ui/Notice";
import { verifyPasswordAction } from "@/lib/actions/auth.actions";
import {
  approveFinancialApproval,
  rejectFinancialApproval,
} from "@/lib/actions/financial-approval.actions";
import type { ApprovalRow } from "@/lib/security/dual-control";
import type { StepUpPurpose } from "@/lib/security/step-up";
import { FINANCIAL_OPERATION_STEP_UP_PURPOSE } from "@/lib/finance/operation-purposes";

/** Approvals carry operation keys; step-up grants need the owning purpose. */
function stepUpPurposeFor(action: string): StepUpPurpose | null {
  return (FINANCIAL_OPERATION_STEP_UP_PURPOSE[action] as StepUpPurpose | null) ?? null;
}
import CediAmount from "@/components/CediAmount";

const EFFECTS: Record<string, string> = {
  "susu.withdrawal":
    "Pays the exact withdrawal recorded here from the customer Susu balance and charges the recorded commission.",
  "susu.withdrawal.reverse":
    "Reverses the original withdrawal, restores the customer balance and reverses its commission.",
  "susu.contribution.reverse":
    "Reverses the recorded contribution and corrects the affected customer balance.",
  "susu.remittance.reverse":
    "Reverses the recorded hand-in and restores the collector outstanding position.",
  "susu.commission.reverse":
    "Records a negative commission for this exact commission and marks the original reversed.",
  "finance.daily_account.correct":
    "Replaces the daily account figures with the corrected snapshot and records the new revision.",
  "branch.transfer.create":
    "Creates the transfer request and reserves the amount at the sending branch. No money moves yet.",
  "branch.transfer.approve":
    "Approves the already reserved transfer. Money moves only at dispatch and receipt.",
  "branch.balance.declare":
    "Records the declared balance, the expected figure and the variance for this branch and asset type.",
  "finance.reconciliation.adjust":
    "Records the reconciliation adjustment for this period. It does not silently change the ledger.",
};

const LABELS: Record<string, string> = {
  "susu.withdrawal": "Susu withdrawal",
  "susu.withdrawal.reverse": "Withdrawal reversal",
  "susu.contribution.reverse": "Contribution reversal",
  "susu.remittance.reverse": "Money handed-in reversal",
  "susu.commission.reverse": "Commission reversal",
  "finance.daily_account.correct": "Daily account correction",
  "branch.transfer.create": "Branch transfer request",
  "branch.transfer.approve": "Branch transfer approval",
  "branch.balance.declare": "Branch balance declaration",
  "finance.reconciliation.adjust": "Reconciliation adjustment",
};

/**
 * Residual E: the maker-checker queue. A different administrator reviews the
 * recorded reason, confirms their own password (which creates a purpose-bound
 * step-up grant) and applies the correction. Nothing is posted until then.
 */
export default function ApprovalsQueue({ initial }: { initial: ApprovalRow[] }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function approve(row: ApprovalRow) {
    setBusy(true);
    setError("");
    const purpose = stepUpPurposeFor(row.action);
    if (!purpose) {
      setError("This operation cannot be applied from the approvals queue.");
      setBusy(false);
      return;
    }
    try {
      const stepUp = await verifyPasswordAction(password, {
        module: "admin",
        purpose,
        targetType: row.targetType,
        targetId: row.targetId,
        // The grant is bound to the operation's own context (withdrawal amount,
        // account revision). Omitting it made the approval unusable.
        context: row.stepUpContext ?? undefined,
      });
      if (!stepUp.success) {
        setError(stepUp.error || "Could not confirm your password.");
        return;
      }
      const token = (stepUp.data as { stepUpToken?: string } | undefined)?.stepUpToken;
      const result = await approveFinancialApproval(row.id, token);
      if (!result.success) {
        setError(result.error || "The correction could not be posted.");
        return;
      }
      setPassword("");
      setOpenId(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function reject(row: ApprovalRow) {
    setBusy(true);
    setError("");
    try {
      const result = await rejectFinancialApproval(row.id, note);
      if (!result.success) {
        setError(result.error || "The request could not be rejected.");
        return;
      }
      setNote("");
      setOpenId(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (initial.length === 0) {
    return (
      <div className="card text-center text-sm text-slate-500">
        <ShieldCheck className="mx-auto mb-2 text-emerald-600" size={22} aria-hidden />
        No financial operation is waiting for a second administrator. Rejected or
        expired requests are not revived; the requester must submit a new one.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <Notice type="error" message={error}>
          {error}
        </Notice>
      )}
      {initial.map((row) => (
        <article key={row.id} className="card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {LABELS[row.action] ?? row.action}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{row.reason}</p>
              <p className="mt-2 text-xs text-slate-500">
                Requested by {row.requestedByEmail} on{" "}
                {new Date(row.createdAt).toLocaleString()} · expires{" "}
                {new Date(row.expiresAt).toLocaleString()}
              </p>
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-2">
                <div>
                  <dt className="font-medium text-slate-500">Target</dt>
                  <dd>
                    {row.targetType} · {row.targetId.slice(0, 10)}…
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-500">Branch</dt>
                  <dd>
                    {row.scopeBranchId
                      ? row.scopeBranchName ?? `${row.scopeBranchId.slice(0, 10)}…`
                      : "Business-wide"}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-500">Policy version</dt>
                  <dd>{row.policyVersionIds ?? "No configured rule (platform floor/default applies)"}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-500">Payload fingerprint</dt>
                  <dd>{row.payloadHash ? row.payloadHash.slice(0, 12) + "…" : "Not bound"}</dd>
                </div>
              </dl>
              <div className="mt-3 space-y-1 text-xs text-slate-600">
                <p>
                  <span className="font-medium text-slate-500">What this approval does: </span>
                  {EFFECTS[row.action] ?? "Applies this exact recorded operation once."}
                </p>
                <p>
                  <span className="font-medium text-slate-500">Why approval is required: </span>
                  {row.exceptionUsed
                    ? "The single-administrator exception was authorised for this request."
                    : `The policy in force at request time (${row.policyVersionIds ?? "platform floor"}) requires a different administrator.`}
                </p>
                <p>
                  <span className="font-medium text-slate-500">Who may apply: </span>
                  a different active administrator in this business with access to the owning
                  module, after confirming their own password and step-up.
                </p>
                <p>
                  Approving applies this exact recorded operation once. Rejecting changes
                  nothing and closes the request; a new attempt needs a new request and a
                  new payload fingerprint.
                </p>
              </div>
            </div>
            {typeof row.amountMinor === "number" && (
              <div className="text-right">
                <p className="text-xs uppercase tracking-wide text-slate-400">Amount</p>
                <p className="text-lg font-semibold text-slate-900">
                  <CediAmount amount={row.amountMinor / 100} />
                </p>
              </div>
            )}
          </div>

          {openId === row.id ? (
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor={`password-${row.id}`}>
                  Your password
                </label>
                <PasswordInput
                  id={`password-${row.id}`}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor={`note-${row.id}`}>
                  Rejection note (only needed to reject)
                </label>
                <input
                  id={`note-${row.id}`}
                  className="input"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={300}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || password.length === 0}
                  onClick={() => approve(row)}
                >
                  <CheckCircle2 size={16} aria-hidden /> Approve and apply once
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || note.trim().length < 3}
                  onClick={() => reject(row)}
                >
                  <XCircle size={16} aria-hidden /> Reject
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => {
                    setOpenId(null);
                    setError("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary mt-4"
              onClick={() => {
                setOpenId(row.id);
                setError("");
                setPassword("");
                setNote("");
              }}
            >
              Review and confirm
            </button>
          )}
        </article>
      ))}
    </div>
  );
}
