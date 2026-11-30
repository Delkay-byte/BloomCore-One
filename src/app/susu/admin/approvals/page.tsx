import { requireTenantAdminSusu } from "@/lib/tenant";
import { listFinancialApprovals } from "@/lib/actions/financial-approval.actions";
import ApprovalsQueue from "@/components/susu/ApprovalsQueue";
import { PageHeader } from "@/components/ui/DataDisplay";

export const metadata = { title: "Financial approvals" };
export const dynamic = "force-dynamic";

/**
 * Maker-checker queue for every financial operation in the unified registry.
 * A request from one administrator is applied only after a different active
 * administrator confirms their own step-up here.
 */
export default async function ApprovalsPage() {
  await requireTenantAdminSusu();
  const rows = await listFinancialApprovals();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial approvals"
        description="Money operations waiting for a different administrator. Each card states the exact effect, policy version and one-time application."
      />
      <ApprovalsQueue initial={rows} />
    </div>
  );
}
