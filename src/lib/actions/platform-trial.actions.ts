"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/platform-auth";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import { grantExceptionalWorkspaceTrial } from "@/lib/billing/workspace-trial";

/**
 * Platform-only additional trial.
 *
 * No tenant route calls this. The operator identity is the verified platform
 * session, never a form value, and the platform audit row is written in the
 * same transaction as the trial.
 */
export async function grantExceptionalTrialAction(input: {
  tenantId: string;
  planCode: string;
  days: number;
  reason: string;
}): Promise<{ success: boolean; error?: string }> {
  const session = await requirePlatformAdmin();
  const limited = await consumeRateLimit(
    "platform:trial:exception",
    session.adminId,
    RATE_LIMITS.adminSensitive
  );
  if (!limited.allowed) {
    return { success: false, error: "Too many administrative requests. Please wait and try again." };
  }
  const result = await grantExceptionalWorkspaceTrial({
    tenantId: input.tenantId,
    planCode: input.planCode,
    days: input.days,
    reason: input.reason,
    operator: { adminId: session.adminId, email: session.email },
  });
  if (!result.ok) return { success: false, error: result.error };
  revalidatePath(`/platform/tenants/${input.tenantId}`);
  return { success: true };
}
