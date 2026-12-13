"use server";

import { revalidatePath } from "next/cache";
import { requireTenantAdmin } from "@/lib/tenant";
import {
  getWorkspaceTrialOverview,
  startWorkspaceTrial,
  type WorkspaceTrialOverview,
} from "@/lib/billing/workspace-trial";

/** Trial state for the signed-in administrator's own workspace. */
export async function getTrialOverviewAction(): Promise<WorkspaceTrialOverview> {
  const ctx = await requireTenantAdmin();
  return getWorkspaceTrialOverview(ctx.tenantId, ctx.userId);
}

/**
 * Explicit trial activation.
 *
 * Only the package code crosses the browser boundary. The tenant, account,
 * timestamps, duration and status are decided on the server.
 */
export async function startTrialAction(
  planCode: string
): Promise<{ success: boolean; error?: string }> {
  const ctx = await requireTenantAdmin();
  const result = await startWorkspaceTrial({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    planCode,
  });
  if (!result.ok) return { success: false, error: result.error };
  revalidatePath("/admin/billing");
  revalidatePath("/admin/dashboard");
  return { success: true };
}
