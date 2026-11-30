import { requireTenantAdmin } from "@/lib/tenant";
import { listFinancialApprovals } from "@/lib/actions/financial-approval.actions";
import ApprovalsQueue from "@/components/susu/ApprovalsQueue";
import { PageHeader } from "@/components/ui/DataDisplay";

export const metadata = { title: "Financial approvals" };
export const dynamic = "force-dynamic";

export default async function AdminApprovalsPage() {
  await requireTenantAdmin();
  const rows = await listFinancialApprovals();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Financial approvals"
        description="Every money operation that needs a second administrator, including branch transfers and balance declarations."
      />
      <ApprovalsQueue initial={rows} />
    </div>
  );
}