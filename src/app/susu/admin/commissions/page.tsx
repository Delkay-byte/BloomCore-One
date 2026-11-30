import { requireTenantAdminSusu } from "@/lib/tenant";
import { listCommissionsForReversal } from "@/lib/actions/commission-reversal.actions";
import CommissionReversalForm from "./CommissionReversalForm";

export const metadata = { title: "Commission reversals" };
export const dynamic = "force-dynamic";

export default async function CommissionReversalsPage() {
  await requireTenantAdminSusu();
  const commissions = await listCommissionsForReversal();
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Susu · Financial control
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">Commission reversals</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Reverse an earned commission only through an independent administrator. The
          original commission is kept and a linked compensating record is posted once the
          approval is applied.
        </p>
      </header>
      <CommissionReversalForm commissions={commissions} />
    </main>
  );
}
