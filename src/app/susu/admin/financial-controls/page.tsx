import Link from "next/link";
import { getFinancialControlOverview } from "@/lib/actions/financial-control.actions";
import { PolicyForm } from "./policy-form";
import { PublishDraftButton } from "./publish-draft";

export const dynamic = "force-dynamic";

function statusLabel(status: string, effectiveFrom: Date, effectiveTo: Date | null, now: Date) {
  if (status === "draft") return "Draft — not effective";
  if (status === "active" && effectiveFrom > now) return "Scheduled";
  if (status === "active" && (!effectiveTo || effectiveTo > now)) return "Effective";
  if (status === "superseded") return "Superseded";
  if (status === "retired") return "Retired";
  if (effectiveTo && effectiveTo <= now) return "Expired";
  return status;
}

export default async function FinancialControlsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const result = await getFinancialControlOverview();
  if (!result.success || !result.data) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="text-xl font-semibold text-slate-900">Financial controls</h1>
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {result.error ?? "Unable to load financial controls."}
        </p>
      </main>
    );
  }
  const overview = result.data;
  const now = new Date();
  const params = await searchParams;
  const editId = typeof params.edit === "string" ? params.edit : null;
  const editDraft = editId
    ? overview.operations
        .flatMap((row) => row.policies)
        .find((policy) => policy.id === editId && policy.status === "draft") ?? null
    : null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Financial control
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Control policy</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          One policy engine decides limits, independent approval and step-up for every
          money operation. Published versions are immutable; the posting records the
          exact version that allowed it.
        </p>
      </header>

      <PolicyForm overview={overview} initial={editDraft} />

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Operations and effective policy</h2>
        <p className="mt-1 text-xs text-slate-600">
          A missing policy never removes a mandatory floor. “Not published” means the
          owner has not set a limit; it does not mean unlimited or unapproved.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-3">Operation</th>
                <th className="py-2 pr-3">Floor</th>
                <th className="py-2 pr-3">Effective version</th>
                <th className="py-2 pr-3">Max (pesewa)</th>
                <th className="py-2 pr-3">Approvals</th>
                <th className="py-2 pr-3">Step-up</th>
                <th className="py-2">Single-admin exception</th>
              </tr>
            </thead>
            <tbody>
              {overview.operations.map((row) => {
                const active = row.policies.find(
                  (policy) =>
                    policy.status === "active" &&
                    policy.effectiveFrom <= now &&
                    (!policy.effectiveTo || policy.effectiveTo > now)
                );
                return (
                  <tr key={row.operation} className="border-b border-slate-100 align-top">
                    <td className="py-2 pr-3 font-medium text-slate-800">{row.label}</td>
                    <td className="py-2 pr-3">
                      {row.floor ? (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                          Mandatory
                        </span>
                      ) : (
                        <span className="text-slate-500">Engine default</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {active ? (
                        <>v{active.version} · {active.scopeType}{active.scopeId ? ` (${active.scopeId.slice(0, 8)}…)` : ""}</>
                      ) : (
                        <span className="text-slate-500">Not published</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      {active?.maxAmountPesewa == null
                        ? "Not set"
                        : active.maxAmountPesewa.toLocaleString("en-GH")}
                    </td>
                    <td className="py-2 pr-3">
                      {active ? active.requiredApprovals : row.floor ? 1 : 0}
                    </td>
                    <td className="py-2 pr-3">
                      {active ? (active.requireStepUp ? "Required" : "Optional") : row.floor ? "Required" : "Engine default"}
                    </td>
                    <td className="py-2">
                      {active
                        ? active.allowSingleAdministratorException
                          ? "Allowed, audited"
                          : "Not allowed"
                        : "Not configured"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Version history</h2>
        <p className="mt-1 text-xs text-slate-600">
          Every version keeps its scope, limits, approvals, step-up, reason, author and
          effective dates. A historical decision can be explained from this record.
        </p>
        {overview.operations.every((row) => row.policies.length === 0) ? (
          <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
            No policy version has been published yet. The platform floor and defaults
            still apply to every operation.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {overview.operations
              .filter((row) => row.policies.length > 0)
              .map((row) => (
                <div key={row.operation}>
                  <h3 className="text-sm font-semibold text-slate-800">{row.label}</h3>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="py-2 pr-3">Version</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Scope</th>
                          <th className="py-2 pr-3">Effective</th>
                          <th className="py-2 pr-3">Min / max / daily</th>
                          <th className="py-2 pr-3">Approvals / step-up</th>
                          <th className="py-2">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {row.policies.map((policy) => (
                          <tr key={policy.id} className="border-b border-slate-100 align-top">
                            <td className="py-2 pr-3 font-medium">v{policy.version}</td>
                            <td className="py-2 pr-3">
                              <div className="flex flex-col gap-1">
                                <span>{statusLabel(policy.status, policy.effectiveFrom, policy.effectiveTo, now)}</span>
                                {policy.status === "draft" ? (
                                  <div className="flex items-center gap-3">
                                    <PublishDraftButton
                                      policyId={policy.id}
                                      version={policy.version}
                                      isAuthor={policy.createdById === overview.currentUserId}
                                    />
                                    <Link
                                      href={`/susu/admin/financial-controls?edit=${policy.id}`}
                                      className="text-[11px] font-medium text-slate-600 underline"
                                    >
                                      Edit draft
                                    </Link>
                                  </div>
                                ) : null}
                              </div>
                            </td>
                            <td className="py-2 pr-3">
                              {policy.scopeType}
                              {policy.scopeId ? ` · ${policy.scopeId.slice(0, 8)}…` : ""}
                            </td>
                            <td className="py-2 pr-3">
                              {policy.effectiveFrom.toISOString().slice(0, 10)}
                              {policy.effectiveTo ? ` → ${policy.effectiveTo.toISOString().slice(0, 10)}` : " → open"}
                            </td>
                            <td className="py-2 pr-3">
                              {policy.minAmountPesewa ?? "—"} / {policy.maxAmountPesewa ?? "—"} /{" "}
                              {policy.dailyCumulativeLimitPesewa ?? "—"}
                            </td>
                            <td className="py-2 pr-3">
                              {policy.requiredApprovals} · {policy.requireStepUp ? "step-up" : "no step-up"}
                            </td>
                            <td className="py-2 max-w-[220px] text-slate-600">{policy.changeReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
    </main>
  );
}