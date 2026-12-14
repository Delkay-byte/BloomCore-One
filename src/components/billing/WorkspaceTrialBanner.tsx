import Link from "next/link";
import { db } from "@/lib/db";
import { formatTrialDateTime, trialDaysRemaining } from "@/lib/billing/workspace-trial";

/**
 * Unobtrusive trial status for the administrator workspace.
 *
 * Server-rendered from the authenticated tenant id. It shows nothing for a
 * business that never started a trial, and it never blocks a page.
 */
export default async function WorkspaceTrialBanner({ tenantId }: { tenantId: string }) {
  const trial = await db.workspaceTrial.findFirst({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: {
      status: true, expiresAt: true, plan: { select: { name: true } },
    },
  });
  if (!trial || !trial.expiresAt) return null;
  if (trial.status === "converted" || trial.status === "cancelled") return null;

  const active = trial.status === "active" && trialDaysRemaining(trial.expiresAt) > 0;
  const days = trialDaysRemaining(trial.expiresAt);
  const expired = !active;
  return (
    <div
      role="status"
      className={
        expired
          ? "mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          : "mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-950"
      }
    >
      <span>
        {expired
          ? `Your ${trial.plan.name} trial ended on ${formatTrialDateTime(trial.expiresAt)}. Records stay available; new money operations need a package.`
          : `${trial.plan.name} trial: ${days} day${days === 1 ? "" : "s"} left, until ${formatTrialDateTime(trial.expiresAt)} (Africa/Accra).`}
      </span>
      <Link href="/admin/billing" className="font-semibold underline decoration-current/40 underline-offset-2">
        {expired ? "Choose a package" : "Billing & Plan"}
      </Link>
    </div>
  );
}
