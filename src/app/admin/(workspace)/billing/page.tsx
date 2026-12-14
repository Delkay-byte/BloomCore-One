import { requireTenantAdmin } from "@/lib/tenant";
import { getBillingOverview } from "@/lib/actions/billing.actions";
import { resolveActorSubscriptionAccess } from "@/lib/billing/access";
import { getWorkspaceTrialOverview } from "@/lib/billing/workspace-trial";
import WorkspaceTrialCard from "@/components/billing/WorkspaceTrialCard";
import BillingClient from "./BillingClient";

export const dynamic = "force-dynamic";

export const metadata = { title: "Billing & Plan | MaaCash" };

/** Business owner subscription and billing. Server resolves the tenant first. */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ payment?: string; state?: string }>;
}) {
  const ctx = await requireTenantAdmin();
  const [overview, access, trial, params] = await Promise.all([
    getBillingOverview(),
    resolveActorSubscriptionAccess(ctx.tenantId, ctx.userId),
    getWorkspaceTrialOverview(ctx.tenantId, ctx.userId),
    searchParams,
  ]);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6">
        <WorkspaceTrialCard overview={trial} />
      </div>
      <BillingClient
        overview={overview}
        paymentRequired={params.payment === "required" && !access.operable}
        accessState={access.reason}
      />
    </div>
  );
}
