"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  grantOwnerAcceptanceAction,
  revokeOwnerAcceptanceAction,
  type OwnerEntitlementPanel as PanelData,
} from "@/lib/actions/owner-entitlement.actions";

/**
 * Platform-console controls for the permanent owner acceptance grant.
 *
 * The browser sends only a chosen account id and a reason. The operator
 * identity, tenant scope, permanence and audit fields are decided on the
 * server from the verified platform session.
 */
export default function OwnerAcceptancePanel({
  tenantId,
  panel,
}: {
  tenantId: string;
  panel: PanelData;
}) {
  const router = useRouter();
  const [userId, setUserId] = useState(panel.admins[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const active = panel.grants.filter((grant) => grant.status === "active");
  const workspaceOpen = panel.workspaceStatus === "ACTIVE" || panel.workspaceStatus === "PENDING_PAYMENT";

  async function grant() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await grantOwnerAcceptanceAction({ tenantId, beneficiaryUserId: userId, reason });
      if (!result.success) setError(result.error ?? "The grant failed.");
      else { setNotice("Permanent owner acceptance access granted."); setReason(""); router.refresh(); }
    } finally { setBusy(false); }
  }

  async function revoke(entitlementId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await revokeOwnerAcceptanceAction({ tenantId, entitlementId, reason: revokeReason });
      if (!result.success) setError(result.error ?? "The revocation failed.");
      else { setNotice("Owner acceptance access revoked. The grant history is preserved."); setRevokeReason(""); router.refresh(); }
    } finally { setBusy(false); }
  }

  return (
    <div className="card bg-white">
      <h2 className="font-semibold text-slate-900 mb-1">Owner acceptance access</h2>
      <p className="text-xs text-slate-500 mb-4">
        A permanent, account-specific testing grant. It is not a subscription, creates no payment,
        and never applies to another administrator in the same business.
      </p>

      {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}

      {active.length > 0 ? (
        <div className="space-y-3">
          {active.map((grant) => (
            <div key={grant.id} className="rounded-lg border border-slate-200 p-3 text-sm">
              <p className="font-medium text-slate-900">{grant.userEmail}</p>
              <p className="text-xs text-slate-500">Granted {grant.effectiveFrom.slice(0, 10)} by {grant.grantedByEmail} · permanent</p>
              <p className="mt-1 text-xs text-slate-600">{grant.reason}</p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <label className="sr-only" htmlFor={`revoke-reason-${grant.id}`}>Revocation reason</label>
                <input
                  id={`revoke-reason-${grant.id}`}
                  className="w-full"
                  placeholder="Reason for revocation (min 10 characters)"
                  value={revokeReason}
                  onChange={(event) => setRevokeReason(event.target.value)}
                />
                <button
                  type="button"
                  className="btn border border-red-300 text-red-700 hover:bg-red-50"
                  disabled={busy || revokeReason.trim().length < 10}
                  onClick={() => revoke(grant.id)}
                >
                  Revoke
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="form-label" htmlFor="owner-account">Administrator account</label>
            <select
              id="owner-account"
              className="w-full"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              disabled={!workspaceOpen || busy}
            >
              {panel.admins.length === 0 && <option value="">No administrator account</option>}
              {panel.admins.map((admin) => (
                <option key={admin.id} value={admin.id}>
                  {admin.fullName} · {admin.email} · {admin.status}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor="owner-reason">Reason</label>
            <input
              id="owner-reason"
              className="w-full"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Owner acceptance testing (min 10 characters)"
              disabled={!workspaceOpen || busy}
            />
          </div>
          {!workspaceOpen && (
            <p className="text-xs text-amber-700">
              This workspace is {panel.workspaceStatus}. A permanent test grant cannot reopen it.
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !workspaceOpen || !userId || reason.trim().length < 10}
            onClick={grant}
          >
            {busy ? "Applying…" : "Grant permanent access"}
          </button>
        </div>
      )}

      {panel.grants.some((grant) => grant.status !== "active") && (
        <div className="mt-5 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Revocation history</h3>
          <ul className="mt-2 space-y-2 text-xs text-slate-600">
            {panel.grants.filter((grant) => grant.status !== "active").map((grant) => (
              <li key={grant.id}>
                {grant.userEmail} · revoked {grant.revokedAt?.slice(0, 10) ?? "unknown"} by {grant.revokedByEmail ?? "unknown"} · {grant.revokeReason ?? "no reason recorded"}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
