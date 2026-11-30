"use client";

import { useState, useTransition } from "react";
import {
  reverseCommission,
  type CommissionReversalCandidate,
} from "@/lib/actions/commission-reversal.actions";
import Notice from "@/components/ui/Notice";
import CediAmount from "@/components/CediAmount";

export default function CommissionReversalForm({
  commissions,
}: {
  commissions: CommissionReversalCandidate[];
}) {
  const [commissionId, setCommissionId] = useState(commissions[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, startTransition] = useTransition();
  const selected = commissions.find((row) => row.id === commissionId);

  function submit() {
    setError("");
    setSuccess("");
    if (!commissionId) {
      setError("Choose the commission to reverse.");
      return;
    }
    if (reason.trim().length < 10) {
      setError("Record a reason of at least 10 characters.");
      return;
    }
    startTransition(async () => {
      const result = await reverseCommission({ commissionId, reason: reason.trim() });
      if (!result.success) {
        if (result.requiresApproval) {
          setSuccess("Reversal queued. A different administrator must approve it in Financial approvals.");
          setReason("");
          return;
        }
        setError(result.error ?? "The reversal could not be requested.");
        return;
      }
      setSuccess("Commission reversal posted. The original record remains linked and traceable.");
      setReason("");
    });
  }

  return (
    <section className="card space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Request a commission reversal</h2>
        <p className="mt-1 text-xs text-slate-600">
          The source commission is resolved from the server and bound to the approval. Change
          the source after approval and the application is refused.
        </p>
      </div>
      {error ? <Notice type="error" message={error} /> : null}
      {success ? <Notice type="success" message={success} /> : null}
      {commissions.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
          No unreversed commission is available in this business.
        </p>
      ) : (
        <>
          <div>
            <label htmlFor="commission-id" className="block text-xs font-medium text-slate-700">
              Source commission
            </label>
            <select
              id="commission-id"
              className="input mt-1 block w-full"
              value={commissionId}
              onChange={(event) => setCommissionId(event.target.value)}
              disabled={pending}
            >
              {commissions.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.accountNumber} · <CediAmount amount={row.amountPesewa / 100} /> ·{" "}
                  {new Date(row.createdAt).toLocaleDateString()} · {row.basis}
                </option>
              ))}
            </select>
            {selected ? (
              <p className="mt-2 text-xs text-slate-500">
                Commission record {selected.id.slice(0, 12)}… · branch{" "}
                {selected.branchId ? selected.branchId.slice(0, 12) + "…" : "unassigned"}
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor="reversal-reason" className="block text-xs font-medium text-slate-700">
              Reason for reversal (minimum 10 characters)
            </label>
            <textarea
              id="reversal-reason"
              className="input mt-1 block w-full"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Explain why this commission must be reversed and what evidence supports it."
              disabled={pending}
            />
          </div>
          <button
            type="button"
            onClick={submit}
            disabled={pending || reason.trim().length < 10}
            className="btn btn-primary"
          >
            {pending ? "Requesting…" : "Request commission reversal"}
          </button>
        </>
      )}
    </section>
  );
}
