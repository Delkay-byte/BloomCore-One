"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileText, ShieldCheck } from "lucide-react";
import {
  getMyAgreementNotices,
  type AgreementNotice,
} from "@/lib/actions/agreement-notice.actions";

const statusStyle: Record<AgreementNotice["status"], string> = {
  action_required: "border-amber-200 bg-amber-50 text-amber-900",
  pending: "border-sky-200 bg-sky-50 text-sky-900",
  current: "border-emerald-200 bg-emerald-50 text-emerald-900",
};

const statusLabel: Record<AgreementNotice["status"], string> = {
  action_required: "Action required",
  pending: "Awaiting countersignature",
  current: "Current",
};

/**
 * Persistent, role-appropriate agreement/notice strip. The server resolves the
 * signed-in role and the exact version; this component never accepts a tenant,
 * user or version from the browser.
 */
export default function AgreementNoticeCard() {
  const [notices, setNotices] = useState<AgreementNotice[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getMyAgreementNotices()
      .then((rows) => {
        if (!cancelled) setNotices(rows);
      })
      .catch(() => {
        // A notice lookup never blocks the dashboard. The dedicated page remains
        // the source of truth and every action re-checks authorization.
        if (!cancelled) setNotices([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The strip is an outstanding-action notice, not a status widget. It appears
  // while something needs the user and disappears once it is done; accepted
  // and countersigned state stays visible on the agreement page itself.
  const outstanding = (notices ?? []).filter(
    (notice) => notice.status === "action_required"
  );
  if (outstanding.length === 0) return null;

  return (
    <section aria-label="Agreements and notices" className="space-y-2">
      {outstanding.map((notice) => (
        <div
          key={notice.id}
          className={"flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 " + statusStyle[notice.status]}
        >
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex-none" aria-hidden>
              {notice.status === "current" ? (
                <CheckCircle2 size={18} />
              ) : notice.scope === "business_agreements" ? (
                <ShieldCheck size={18} />
              ) : (
                <FileText size={18} />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {notice.title} <span className="font-normal opacity-80">· v{notice.version}</span>
              </p>
              <p className="mt-0.5 text-xs opacity-90">{notice.detail}</p>
              <span className="mt-1 inline-block rounded-full border border-current/20 px-2 py-0.5 text-[11px] font-medium">
                {statusLabel[notice.status]}
              </span>
            </div>
          </div>
          <Link href={notice.href} className="btn btn-secondary btn-sm flex-none">
            {notice.actionLabel} <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      ))}
    </section>
  );
}
