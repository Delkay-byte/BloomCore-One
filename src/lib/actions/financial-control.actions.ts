"use server";

/**
 * Phase 2 — financial-control policy administration.
 *
 * A published version is immutable. Publishing closes the previous active row
 * with an effective end date and inserts a new version; nothing is edited in
 * place. Every posting cites the version ids that produced its decision.
 */

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireTenantAdmin } from "@/lib/tenant";
import {
  FINANCIAL_OPERATIONS,
  FINANCIAL_OPERATION_LABELS,
  POLICY_SCOPE_TYPES,
  RISK_CATEGORIES,
  createControlPolicyVersion,
  isFinancialOperation,
  listControlPolicies,
  publishControlPolicyVersion,
  updateControlPolicyDraft,
  type FinancialOperation,
  type PolicyScopeType,
  type RiskCategory,
} from "@/lib/finance/control-policy";

export interface ControlPolicyOverview {
  operations: Array<{
    operation: FinancialOperation;
    label: string;
    floor: boolean;
    policies: Awaited<ReturnType<typeof listControlPolicies>>;
  }>;
  branches: Array<{ id: string; name: string }>;
  administrators: Array<{ id: string; name: string; email: string }>;
  currentUserId: string;
}

export interface PolicyActionResponse {
  success: boolean;
  error?: string;
  version?: number;
  policyId?: string;
}

const MANDATORY_FLOOR = new Set<FinancialOperation>([
  "susu.withdrawal",
  "finance.daily_account.correct",
]);

export async function getFinancialControlOverview(): Promise<{
  success: boolean;
  error?: string;
  data?: ControlPolicyOverview;
}> {
  try {
    const admin = await requireTenantAdmin();
    const [policies, branches, administrators] = await Promise.all([
      listControlPolicies(admin.tenantId),
      db.location.findMany({
        where: { tenantId: admin.tenantId },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      db.user.findMany({
        where: { tenantId: admin.tenantId, role: "admin", status: "active" },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true, email: true },
      }),
    ]);
    return {
      success: true,
      data: {
        operations: FINANCIAL_OPERATIONS.map((operation) => ({
          operation,
          label: FINANCIAL_OPERATION_LABELS[operation],
          floor: MANDATORY_FLOOR.has(operation),
          policies: policies.filter((row) => row.operation === operation),
        })),
        branches,
        currentUserId: admin.userId,
        administrators: administrators.map((row) => ({
          id: row.id,
          name: row.fullName,
          email: row.email,
        })),
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unable to load financial controls.",
    };
  }
}

function optionalPesewa(value: string, label: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^[0-9]+$/.test(trimmed)) {
    return { ok: false, error: `${label} must be a whole number of pesewa.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    return { ok: false, error: `${label} is too large.` };
  }
  return { ok: true, value: parsed };
}

export async function publishFinancialControlPolicy(input: {
  operation: string;
  scopeType: string;
  scopeId?: string | null;
  riskCategory: string;
  minAmountPesewa?: string;
  maxAmountPesewa?: string;
  dailyCumulativeLimitPesewa?: string;
  requiredApprovals: string;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
  changeReason: string;
  effectiveFrom?: string;
  status?: "draft" | "active";
}): Promise<PolicyActionResponse> {
  try {
    const admin = await requireTenantAdmin();
    if (input.status === "active") {
      return {
        success: false,
        error: "Save a draft first. A different administrator must publish it.",
      };
    }
    if (!isFinancialOperation(input.operation)) {
      return { success: false, error: "Choose a financial operation." };
    }
    if (!(POLICY_SCOPE_TYPES as readonly string[]).includes(input.scopeType)) {
      return { success: false, error: "Choose a scope." };
    }
    if (!(RISK_CATEGORIES as readonly string[]).includes(input.riskCategory)) {
      return { success: false, error: "Choose a risk category." };
    }
    const min = optionalPesewa(input.minAmountPesewa ?? "", "Minimum amount");
    if (!min.ok) return { success: false, error: min.error };
    const max = optionalPesewa(input.maxAmountPesewa ?? "", "Maximum amount");
    if (!max.ok) return { success: false, error: max.error };
    const daily = optionalPesewa(input.dailyCumulativeLimitPesewa ?? "", "Daily cumulative limit");
    if (!daily.ok) return { success: false, error: daily.error };
    if (!/^[01]$/.test(input.requiredApprovals.trim())) {
      return { success: false, error: "Required approvals must be 0 or 1." };
    }
    let effectiveFrom: Date | undefined;
    if (input.effectiveFrom?.trim()) {
      const parsed = new Date(input.effectiveFrom);
      if (Number.isNaN(parsed.getTime())) {
        return { success: false, error: "Enter a valid effective date." };
      }
      effectiveFrom = parsed;
    }
    const result = await createControlPolicyVersion({
      tenantId: admin.tenantId,
      operation: input.operation,
      scopeType: input.scopeType as PolicyScopeType,
      scopeId: input.scopeType === "tenant" ? null : input.scopeId?.trim() || null,
      riskCategory: input.riskCategory as RiskCategory,
      minAmountPesewa: min.value,
      maxAmountPesewa: max.value,
      dailyCumulativeLimitPesewa: daily.value,
      requiredApprovals: Number(input.requiredApprovals),
      requireStepUp: input.requireStepUp,
      allowSingleAdministratorException: input.allowSingleAdministratorException,
      changeReason: input.changeReason,
      createdById: admin.userId,
      effectiveFrom,
      status: input.status ?? "active",
    });
    if (!result.ok) return { success: false, error: result.error };
    revalidatePath("/susu/admin/financial-controls");
    revalidatePath("/susu/admin/approvals");
    return { success: true, version: result.version, policyId: result.id };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unable to publish the policy.",
    };
  }
}

export async function updateFinancialControlPolicyDraft(input: {
  policyId: string;
  riskCategory: string;
  minAmountPesewa?: string;
  maxAmountPesewa?: string;
  dailyCumulativeLimitPesewa?: string;
  requiredApprovals: string;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
  changeReason: string;
  effectiveFrom?: string;
}): Promise<PolicyActionResponse> {
  try {
    const admin = await requireTenantAdmin();
    if (typeof input.policyId !== "string" || !input.policyId) {
      return { success: false, error: "Choose a draft policy." };
    }
    if (!(RISK_CATEGORIES as readonly string[]).includes(input.riskCategory)) {
      return { success: false, error: "Choose a risk category." };
    }
    const min = optionalPesewa(input.minAmountPesewa ?? "", "Minimum amount");
    if (!min.ok) return { success: false, error: min.error };
    const max = optionalPesewa(input.maxAmountPesewa ?? "", "Maximum amount");
    if (!max.ok) return { success: false, error: max.error };
    const daily = optionalPesewa(input.dailyCumulativeLimitPesewa ?? "", "Daily cumulative limit");
    if (!daily.ok) return { success: false, error: daily.error };
    if (!/^[01]$/.test(input.requiredApprovals.trim())) {
      return { success: false, error: "Required approvals must be 0 or 1." };
    }
    let effectiveFrom: Date | undefined;
    if (input.effectiveFrom?.trim()) {
      const parsed = new Date(input.effectiveFrom);
      if (Number.isNaN(parsed.getTime())) {
        return { success: false, error: "Enter a valid effective date." };
      }
      effectiveFrom = parsed;
    }
    const result = await updateControlPolicyDraft({
      tenantId: admin.tenantId,
      policyId: input.policyId,
      updatedById: admin.userId,
      riskCategory: input.riskCategory as RiskCategory,
      minAmountPesewa: min.value,
      maxAmountPesewa: max.value,
      dailyCumulativeLimitPesewa: daily.value,
      requiredApprovals: Number(input.requiredApprovals),
      requireStepUp: input.requireStepUp,
      allowSingleAdministratorException: input.allowSingleAdministratorException,
      changeReason: input.changeReason,
      effectiveFrom,
    });
    if (!result.ok) return { success: false, error: result.error };
    revalidatePath("/susu/admin/financial-controls");
    return { success: true, version: result.version, policyId: result.id };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unable to update the draft.",
    };
  }
}

export async function publishDraftFinancialControlPolicy(
  policyId: string
): Promise<PolicyActionResponse> {
  try {
    const admin = await requireTenantAdmin();
    if (typeof policyId !== "string" || !policyId) {
      return { success: false, error: "Choose a draft policy." };
    }
    const result = await publishControlPolicyVersion({
      tenantId: admin.tenantId,
      policyId,
      publishedById: admin.userId,
    });
    if (!result.ok) return { success: false, error: result.error };
    revalidatePath("/susu/admin/financial-controls");
    revalidatePath("/susu/admin/approvals");
    return { success: true, version: result.version, policyId: result.id };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unable to publish the draft.",
    };
  }
}