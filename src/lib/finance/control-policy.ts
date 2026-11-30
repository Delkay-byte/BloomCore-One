import { db } from "@/lib/db";
import { createAuditLogTx } from "@/lib/audit";

/**
 * Unified financial control policy (Phase 1, C3).
 *
 * One configurable engine decides, for a named money-moving operation and an
 * integer-pesewa amount, whether the operation posts directly, needs a fresh
 * step-up authentication, needs an independent second administrator, or is
 * blocked outright.
 *
 * Design rules that the implementation must keep:
 *
 * 1. Money is integer pesewa everywhere. No float comparisons, no rounding
 *    drift between the decision and the posting.
 * 2. No value is invented. A tenant with no policy row gets today's behaviour
 *    (post directly, no step-up, no approval). The owner decision on real
 *    thresholds is recorded separately; this engine never guesses one.
 * 3. Strictest-wins precedence. Tenant, branch and actor rules are all
 *    evaluated; the most restrictive result per dimension applies. A branch or
 *    actor rule can raise a requirement but can never relax a stricter
 *    business-wide rule.
 * 4. Versions are immutable and effective-dated. A change inserts a new row and
 *    supersedes the old one, so a historical decision can always name the exact
 *    policy version that produced it.
 * 5. Fail closed on anything the engine cannot prove: an unknown daily spend
 *    with a configured daily cap blocks, and a required second administrator
 *    with none available blocks unless the tenant explicitly configured the
 *    single-administrator exception.
 */


import {
  DAILY_TRACKED_OPERATIONS,
  FINANCIAL_OPERATIONS,
  MAX_REQUIRED_APPROVALS,
  POLICY_SCOPE_TYPES,
  evaluateControlPolicy,
  isFinancialOperation,
  requiresIndependentApproval,
  scopeKeyFor,
  type ControlDecision,
  type ControlPolicyRule,
  type FinancialOperation,
  type PolicyScopeType,
  type RiskCategory,
} from "./control-policy-engine";

export * from "./control-policy-engine";

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export async function loadControlPolicyRules(
  tenantId: string,
  operation: FinancialOperation,
  at: Date
): Promise<ControlPolicyRule[]> {
  const rows = await db.financialControlPolicy.findMany({
    where: {
      tenantId,
      operation,
      status: "active",
      effectiveFrom: { lte: at },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
    },
    select: {
      id: true,
      operation: true,
      scopeType: true,
      scopeId: true,
      version: true,
      riskCategory: true,
      status: true,
      effectiveFrom: true,
      effectiveTo: true,
      minAmountPesewa: true,
      maxAmountPesewa: true,
      dailyCumulativeLimitPesewa: true,
      requiredApprovals: true,
      requireStepUp: true,
      allowSingleAdministratorException: true,
    },
    orderBy: [{ scopeType: "asc" }, { version: "desc" }],
  });
  return rows;
}

export async function countActiveAdministrators(
  tenantId: string,
  excludeUserId: string
): Promise<number> {
  return db.user.count({
    where: { tenantId, role: "admin", status: "active", id: { not: excludeUserId } },
  });
}

export interface DecisionRequest {
  tenantId: string;
  operation: FinancialOperation;
  amountPesewa: number;
  branchId?: string | null;
  actorId: string;
  at?: Date;
  dailySpentPesewa?: number | null;
  /** Pre-computed by the caller when it already knows the administrator count. */
  secondAdministratorAvailable?: boolean;
}

/**
 * Load the live rules for the tenant and evaluate them for this operation.
 * Every caller that posts money through a controlled operation must use this
 * rather than comparing amounts to a constant in a component.
 */
export async function resolveControlDecision(
  request: DecisionRequest
): Promise<ControlDecision> {
  const at = request.at ?? new Date();
  const [rules, secondAdministrators] = await Promise.all([
    loadControlPolicyRules(request.tenantId, request.operation, at),
    request.secondAdministratorAvailable !== undefined
      ? Promise.resolve(request.secondAdministratorAvailable ? 1 : 0)
      : countActiveAdministrators(request.tenantId, request.actorId),
  ]);
  return evaluateControlPolicy(rules, {
    operation: request.operation,
    amountPesewa: request.amountPesewa,
    branchId: request.branchId ?? null,
    actorId: request.actorId,
    at,
    dailySpentPesewa: request.dailySpentPesewa,
    secondAdministratorAvailable: secondAdministrators > 0,
  });
}

export interface PolicyDraft {
  tenantId: string;
  operation: FinancialOperation;
  scopeType: PolicyScopeType;
  scopeId?: string | null;
  riskCategory?: RiskCategory;
  minAmountPesewa?: number | null;
  maxAmountPesewa?: number | null;
  dailyCumulativeLimitPesewa?: number | null;
  requiredApprovals: number;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
  changeReason: string;
  createdById: string;
  effectiveFrom?: Date;
  /** Drafts are editable in the administration screen until published. */
  status?: "draft" | "active";
}

export type PolicyValidation = { ok: true } | { ok: false; error: string };

export function validatePolicyDraft(draft: PolicyDraft): PolicyValidation {
  if (!isFinancialOperation(draft.operation)) {
    return { ok: false, error: "Unknown financial operation." };
  }
  if (!(POLICY_SCOPE_TYPES as readonly string[]).includes(draft.scopeType)) {
    return { ok: false, error: "Unknown policy scope." };
  }
  if (
    requiresIndependentApproval(draft.operation) &&
    draft.requiredApprovals < 1
  ) {
    return {
      ok: false,
      error:
        "This operation always needs an independent administrator; the policy cannot remove that requirement.",
    };
  }
  if (draft.scopeType === "tenant" && draft.scopeId) {
    return { ok: false, error: "A business-wide policy must not name a branch or user." };
  }
  if (draft.scopeType !== "tenant" && !draft.scopeId) {
    return { ok: false, error: "Choose the branch or user this policy applies to." };
  }
  if (!Number.isInteger(draft.requiredApprovals) || draft.requiredApprovals < 0) {
    return { ok: false, error: "Required approvals must be 0 or 1." };
  }
  if (draft.requiredApprovals > MAX_REQUIRED_APPROVALS) {
    return {
      ok: false,
      error:
        "This ledger records one independent approver. Configure 0 or 1 approvals; a second approver is not supported.",
    };
  }
  const amounts: Array<[string, number | null | undefined]> = [
    ["Minimum amount", draft.minAmountPesewa],
    ["Maximum amount", draft.maxAmountPesewa],
    ["Daily limit", draft.dailyCumulativeLimitPesewa],
  ];
  for (const [label, value] of amounts) {
    if (value === null || value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0) {
      return { ok: false, error: `${label} must be a whole number of pesewa.` };
    }
  }
  if (
    draft.minAmountPesewa !== null &&
    draft.minAmountPesewa !== undefined &&
    draft.maxAmountPesewa !== null &&
    draft.maxAmountPesewa !== undefined &&
    draft.minAmountPesewa > draft.maxAmountPesewa
  ) {
    return { ok: false, error: "The minimum amount cannot exceed the maximum amount." };
  }
  if (draft.requireStepUp === false && draft.requiredApprovals > 0) {
    return {
      ok: false,
      error: "An approval step must also require a fresh step-up authentication.",
    };
  }
  if (
    draft.dailyCumulativeLimitPesewa !== null &&
    draft.dailyCumulativeLimitPesewa !== undefined &&
    !DAILY_TRACKED_OPERATIONS.includes(draft.operation)
  ) {
    return {
      ok: false,
      error:
        "A daily cumulative limit is only supported for Susu withdrawals in this release.",
    };
  }
  if (draft.allowSingleAdministratorException && draft.requiredApprovals === 0) {
    return {
      ok: false,
      error: "The single-administrator exception only applies to an operation that requires approval.",
    };
  }
  if (!draft.changeReason.trim()) {
    return { ok: false, error: "Record why this policy is being changed." };
  }
  return { ok: true };
}

export interface PolicyWriteResult {
  ok: boolean;
  error?: string;
  id?: string;
  version?: number;
}

/**
 * Insert a new policy version and supersede the previous active one for the
 * same operation and scope. The old row is closed with `effectiveTo`, never
 * rewritten or deleted, so history stays reconstructable.
 */
export async function createControlPolicyVersion(
  draft: PolicyDraft
): Promise<PolicyWriteResult> {
  const validation = validatePolicyDraft(draft);
  if (!validation.ok) return { ok: false, error: validation.error };

  const effectiveFrom = draft.effectiveFrom ?? new Date();
  const scopeKey = scopeKeyFor(draft.scopeType, draft.scopeId ?? null);
  const isDraft = draft.status === "draft";

  return db.$transaction(async (tx) => {
    const latest = await tx.financialControlPolicy.findFirst({
      where: { tenantId: draft.tenantId, operation: draft.operation, scopeKey },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const version = (latest?.version ?? 0) + 1;

    if (!isDraft) {
      await tx.financialControlPolicy.updateMany({
        where: { tenantId: draft.tenantId, operation: draft.operation, scopeKey, status: "active" },
        data: { status: "superseded", effectiveTo: effectiveFrom },
      });
    }

    const created = await tx.financialControlPolicy.create({
      data: {
        tenantId: draft.tenantId,
        operation: draft.operation,
        scopeType: draft.scopeType,
        scopeId: draft.scopeId ?? null,
        scopeKey,
        riskCategory: draft.riskCategory ?? "routine",
        version,
        status: isDraft ? "draft" : "active",
        effectiveFrom,
        minAmountPesewa: draft.minAmountPesewa ?? null,
        maxAmountPesewa: draft.maxAmountPesewa ?? null,
        dailyCumulativeLimitPesewa: draft.dailyCumulativeLimitPesewa ?? null,
        requiredApprovals: draft.requiredApprovals,
        requireStepUp: draft.requireStepUp,
        allowSingleAdministratorException: draft.allowSingleAdministratorException,
        changeReason: draft.changeReason.trim(),
        createdById: draft.createdById,
      },
      select: { id: true, version: true },
    });

    await createAuditLogTx(tx, {
      userId: draft.createdById,
      tenantId: draft.tenantId,
      action: isDraft ? "finance.control_policy_drafted" : "finance.control_policy_changed",
      entityType: "financialControlPolicy",
      entityId: created.id,
      details: {
        operation: draft.operation,
        scopeType: draft.scopeType,
        scopeId: draft.scopeId ?? null,
        version: created.version,
        previousVersion: latest?.version ?? null,
        requiredApprovals: draft.requiredApprovals,
        requireStepUp: draft.requireStepUp,
        minAmountPesewa: draft.minAmountPesewa ?? null,
        maxAmountPesewa: draft.maxAmountPesewa ?? null,
        dailyCumulativeLimitPesewa: draft.dailyCumulativeLimitPesewa ?? null,
        changeReason: draft.changeReason.trim(),
      },
    });

    return { ok: true, id: created.id, version: created.version };
  });
}

export interface UpdatePolicyDraftInput {
  tenantId: string;
  policyId: string;
  updatedById: string;
  riskCategory?: PolicyDraft["riskCategory"];
  minAmountPesewa?: number | null;
  maxAmountPesewa?: number | null;
  dailyCumulativeLimitPesewa?: number | null;
  requiredApprovals: number;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
  changeReason: string;
  effectiveFrom?: Date;
}

/**
 * Edit a draft before it is published. The operation, scope and version are
 * fixed so an edited draft cannot collide with another version group; the
 * row stays a draft, keeps its original author, and records the editor in an
 * append-only audit entry. Published rows never pass this function.
 */
export async function updateControlPolicyDraft(
  input: UpdatePolicyDraftInput
): Promise<PolicyWriteResult> {
  const row = await db.financialControlPolicy.findFirst({
    where: { id: input.policyId, tenantId: input.tenantId, status: "draft" },
  });
  if (!row) return { ok: false, error: "Draft policy not found." };

  const draft: PolicyDraft = {
    tenantId: input.tenantId,
    operation: row.operation as FinancialOperation,
    scopeType: row.scopeType as PolicyDraft["scopeType"],
    scopeId: row.scopeId ?? undefined,
    riskCategory: input.riskCategory ?? (row.riskCategory as PolicyDraft["riskCategory"]),
    minAmountPesewa: input.minAmountPesewa ?? null,
    maxAmountPesewa: input.maxAmountPesewa ?? null,
    dailyCumulativeLimitPesewa: input.dailyCumulativeLimitPesewa ?? null,
    requiredApprovals: input.requiredApprovals,
    requireStepUp: input.requireStepUp,
    allowSingleAdministratorException: input.allowSingleAdministratorException,
    changeReason: input.changeReason,
    createdById: row.createdById,
    effectiveFrom: input.effectiveFrom ?? row.effectiveFrom,
  };
  const validation = validatePolicyDraft(draft);
  if (!validation.ok) return { ok: false, error: validation.error };

  return db.$transaction(async (tx) => {
    const updated = await tx.financialControlPolicy.updateMany({
      where: { id: row.id, tenantId: input.tenantId, status: "draft" },
      data: {
        riskCategory: draft.riskCategory ?? "routine",
        effectiveFrom: draft.effectiveFrom,
        minAmountPesewa: draft.minAmountPesewa ?? null,
        maxAmountPesewa: draft.maxAmountPesewa ?? null,
        dailyCumulativeLimitPesewa: draft.dailyCumulativeLimitPesewa ?? null,
        requiredApprovals: draft.requiredApprovals,
        requireStepUp: draft.requireStepUp,
        allowSingleAdministratorException: draft.allowSingleAdministratorException,
        changeReason: draft.changeReason.trim(),
      },
    });
    if (updated.count !== 1) throw new Error("POLICY_NOT_EDITABLE");

    await createAuditLogTx(tx, {
      userId: input.updatedById,
      tenantId: input.tenantId,
      action: "finance.control_policy_draft_updated",
      entityType: "financialControlPolicy",
      entityId: row.id,
      details: {
        operation: row.operation,
        scopeType: row.scopeType,
        scopeId: row.scopeId,
        version: row.version,
        previous: {
          minAmountPesewa: row.minAmountPesewa,
          maxAmountPesewa: row.maxAmountPesewa,
          dailyCumulativeLimitPesewa: row.dailyCumulativeLimitPesewa,
          requiredApprovals: row.requiredApprovals,
          requireStepUp: row.requireStepUp,
          changeReason: row.changeReason,
        },
        next: {
          minAmountPesewa: draft.minAmountPesewa ?? null,
          maxAmountPesewa: draft.maxAmountPesewa ?? null,
          dailyCumulativeLimitPesewa: draft.dailyCumulativeLimitPesewa ?? null,
          requiredApprovals: draft.requiredApprovals,
          requireStepUp: draft.requireStepUp,
          changeReason: draft.changeReason.trim(),
        },
      },
    });

    return { ok: true, id: row.id, version: row.version };
  });
}

export interface PublishPolicyInput {
  tenantId: string;
  policyId: string;
  publishedById: string;
}

/**
 * Publish an existing draft. Publishing does not rewrite the draft's rules;
 * it closes the previously effective version and makes this authored version
 * the one new postings cite. The draft stays in history with its author and
 * reason.
 */
export async function publishControlPolicyVersion(
  input: PublishPolicyInput
): Promise<PolicyWriteResult> {
  const row = await db.financialControlPolicy.findFirst({
    where: { id: input.policyId, tenantId: input.tenantId, status: "draft" },
  });
  if (!row) return { ok: false, error: "Draft policy not found." };
  if (row.createdById === input.publishedById) {
    return {
      ok: false,
      error: "A different administrator must publish a policy draft.",
    };
  }

  const draft: PolicyDraft = {
    tenantId: row.tenantId!,
    operation: row.operation as FinancialOperation,
    scopeType: row.scopeType as PolicyDraft["scopeType"],
    scopeId: row.scopeId ?? undefined,
    riskCategory: row.riskCategory as PolicyDraft["riskCategory"],
    minAmountPesewa: row.minAmountPesewa,
    maxAmountPesewa: row.maxAmountPesewa,
    dailyCumulativeLimitPesewa: row.dailyCumulativeLimitPesewa,
    requiredApprovals: row.requiredApprovals,
    requireStepUp: row.requireStepUp,
    allowSingleAdministratorException: row.allowSingleAdministratorException,
    changeReason: row.changeReason,
    createdById: input.publishedById,
    effectiveFrom: row.effectiveFrom,
  };
  const validation = validatePolicyDraft(draft);
  if (!validation.ok) return { ok: false, error: validation.error };

  return db.$transaction(async (tx) => {
    await tx.financialControlPolicy.updateMany({
      where: {
        tenantId: row.tenantId!,
        operation: row.operation,
        scopeKey: row.scopeKey,
        status: "active",
      },
      data: { status: "superseded", effectiveTo: row.effectiveFrom },
    });
    const updated = await tx.financialControlPolicy.updateMany({
      where: { id: row.id, tenantId: row.tenantId!, status: "draft" },
      data: {
        status: "active",
        approvedById: input.publishedById,
        approvedAt: new Date(),
      },
    });
    if (updated.count !== 1) throw new Error("POLICY_CONFLICT");

    await createAuditLogTx(tx, {
      userId: input.publishedById,
      tenantId: row.tenantId!,
      action: "finance.control_policy_published",
      entityType: "financialControlPolicy",
      entityId: row.id,
      details: {
        operation: row.operation,
        scopeType: row.scopeType,
        scopeId: row.scopeId,
        version: row.version,
        requiredApprovals: row.requiredApprovals,
        requireStepUp: row.requireStepUp,
        minAmountPesewa: row.minAmountPesewa,
        maxAmountPesewa: row.maxAmountPesewa,
        dailyCumulativeLimitPesewa: row.dailyCumulativeLimitPesewa,
        changeReason: row.changeReason,
        authoredById: row.createdById,
      },
    });

    return { ok: true, id: row.id, version: row.version };
  });
}

export interface ControlPolicyRow {
  id: string;
  operation: string;
  scopeType: string;
  scopeId: string | null;
  riskCategory: string;
  version: number;
  status: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  minAmountPesewa: number | null;
  maxAmountPesewa: number | null;
  dailyCumulativeLimitPesewa: number | null;
  requiredApprovals: number;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
  changeReason: string;
  createdById: string;
}

export async function listControlPolicies(tenantId: string): Promise<ControlPolicyRow[]> {
  return db.financialControlPolicy.findMany({
    where: { tenantId },
    orderBy: [{ operation: "asc" }, { scopeKey: "asc" }, { version: "desc" }],
    select: {
      id: true,
      operation: true,
      scopeType: true,
      scopeId: true,
      riskCategory: true,
      version: true,
      status: true,
      effectiveFrom: true,
      effectiveTo: true,
      minAmountPesewa: true,
      maxAmountPesewa: true,
      dailyCumulativeLimitPesewa: true,
      requiredApprovals: true,
      requireStepUp: true,
      allowSingleAdministratorException: true,
      changeReason: true,
      createdById: true,
    },
  });
}
