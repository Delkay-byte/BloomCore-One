/**
 * Shared fixture for regression tests of the step-up, commission, idempotency
 * and balance rules.
 *
 * Those tests exercise one administrator. Since Phase 1's mandatory floor a
 * withdrawal or a daily-account correction always needs either a second
 * administrator or an owner-authored sole-administrator exception. The
 * exception is the honest route for a single-administrator tenant: it is
 * configured here explicitly, it requires a written reason, it is
 * step-up-authenticated, and it is audited and notified exactly as in
 * production.
 */

import { createControlPolicyVersion, type FinancialOperation } from "@/lib/finance/control-policy";

export const SOLE_ADMIN_REASON =
  "Sole administrator exception recorded by the test fixture";

export async function allowSoleAdministratorException(
  tenantId: string,
  createdById: string,
  operation: Extract<FinancialOperation, "susu.withdrawal" | "finance.daily_account.correct">
): Promise<void> {
  const result = await createControlPolicyVersion({
    tenantId,
    operation,
    scopeType: "tenant",
    requiredApprovals: 1,
    requireStepUp: true,
    allowSingleAdministratorException: true,
    changeReason: "Test: the owner authorises sole-administrator exceptions",
    createdById,
  });
  if (!result.ok) throw new Error(result.error);
}
