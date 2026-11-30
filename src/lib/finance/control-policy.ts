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

export const FINANCIAL_OPERATIONS = [
  "susu.withdrawal",
  "susu.withdrawal.reverse",
  "susu.contribution.reverse",
  "susu.remittance.reverse",
  "susu.commission.reverse",
  "finance.daily_account.correct",
  "branch.transfer.create",
  "branch.transfer.approve",
  "branch.balance.declare",
] as const;

export type FinancialOperation = (typeof FINANCIAL_OPERATIONS)[number];

export function isFinancialOperation(value: string): value is FinancialOperation {
  return (FINANCIAL_OPERATIONS as readonly string[]).includes(value);
}

export const FINANCIAL_OPERATION_LABELS: Record<FinancialOperation, string> = {
  "susu.withdrawal": "Susu withdrawal",
  "susu.withdrawal.reverse": "Susu withdrawal reversal",
  "susu.contribution.reverse": "Susu contribution reversal",
  "susu.remittance.reverse": "Collector remittance reversal",
  "susu.commission.reverse": "Commission reversal",
  "finance.daily_account.correct": "Daily account correction",
  "branch.transfer.create": "Branch transfer request",
  "branch.transfer.approve": "Branch transfer approval",
  "branch.balance.declare": "Branch balance declaration",
};

export const POLICY_SCOPE_TYPES = ["tenant", "branch", "actor"] as const;
export type PolicyScopeType = (typeof POLICY_SCOPE_TYPES)[number];

export const RISK_CATEGORIES = ["routine", "elevated", "high_value", "critical"] as const;
export type RiskCategory = (typeof RISK_CATEGORIES)[number];

/** The approval ledger records one independent approver; more is not supported. */
export const MAX_REQUIRED_APPROVALS = 1;

/**
 * Operations whose daily cumulative spend this build can prove. A daily cap on
 * any other operation would fail closed forever, so it is rejected at
 * configuration time instead of silently blocking every attempt.
 */
export const DAILY_TRACKED_OPERATIONS: readonly FinancialOperation[] = [
  "susu.withdrawal",
];

/**
 * Operations that always need a second person, whatever the owner configures.
 *
 * Separation of duties is a control, not a preference: an owner policy may add
 * requirements, and may choose the GH cedis ceilings, but it can never remove
 * this floor. Without it, a tenant with no policy rows would post a withdrawal
 * for a single administrator, which is exactly the failure Phase 1 exists to
 * prevent.
 */
export const MANDATORY_APPROVAL_OPERATIONS: readonly FinancialOperation[] = [
  "susu.withdrawal",
  "finance.daily_account.correct",
];

export function requiresIndependentApproval(operation: string): boolean {
  return (MANDATORY_APPROVAL_OPERATIONS as readonly string[]).includes(operation);
}

export interface ControlPolicyRule {
  id: string;
  operation: string;
  scopeType: string;
  scopeId: string | null;
  version: number;
  riskCategory: string;
  status: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  minAmountPesewa: number | null;
  maxAmountPesewa: number | null;
  dailyCumulativeLimitPesewa: number | null;
  requiredApprovals: number;
  requireStepUp: boolean;
  allowSingleAdministratorException: boolean;
}

export interface ControlPolicyQuery {
  operation: FinancialOperation;
  amountPesewa: number;
  branchId?: string | null;
  actorId: string;
  at: Date;
  /**
   * Total already posted for this operation today by the same scope. `null`
   * means "cannot be proven"; `undefined` means the caller is not subject to a
   * daily cap. A configured cap with an unprovable total fails closed.
   */
  dailySpentPesewa?: number | null;
  secondAdministratorAvailable: boolean;
}

export interface PolicyContribution {
  ruleId: string;
  version: number;
  scopeType: string;
  dimension: string;
  value: string;
}

export interface ControlDecision {
  allowed: boolean;
  blocked: boolean;
  blockReason: string | null;
  blockMessage: string | null;
  requiresApproval: boolean;
  requiredApprovals: number;
  requiresStepUp: boolean;
  singleAdministratorException: boolean;
  riskCategory: string;
  maxAmountPesewa: number | null;
  dailyCumulativeLimitPesewa: number | null;
  policyVersionIds: string[];
  contributions: PolicyContribution[];
}

export function scopeKeyFor(scopeType: string, scopeId: string | null | undefined): string {
  return `${scopeType}:${scopeId && scopeId.length > 0 ? scopeId : "*"}`;
}

/** A rule is live when it is active, in force, in scope and the amount clears
 *  its activation floor. A rule with no floor always applies. */
export function ruleAppliesTo(
  rule: ControlPolicyRule,
  query: ControlPolicyQuery
): boolean {
  if (rule.status !== "active") return false;
  if (rule.operation !== query.operation) return false;
  if (rule.effectiveFrom.getTime() > query.at.getTime()) return false;
  if (rule.effectiveTo && rule.effectiveTo.getTime() <= query.at.getTime()) return false;
  if (rule.scopeType === "branch" && (!rule.scopeId || rule.scopeId !== query.branchId)) {
    return false;
  }
  if (rule.scopeType === "actor" && (!rule.scopeId || rule.scopeId !== query.actorId)) {
    return false;
  }
  if (rule.scopeType !== "tenant" && rule.scopeType !== "branch" && rule.scopeType !== "actor") {
    return false;
  }
  if (rule.minAmountPesewa !== null && query.amountPesewa < rule.minAmountPesewa) return false;
  return true;
}

function strictestCategory(a: string, b: string): string {
  const order = (value: string) => {
    const index = (RISK_CATEGORIES as readonly string[]).indexOf(value);
    return index < 0 ? 0 : index;
  };
  return order(b) > order(a) ? b : a;
}

/**
 * Pure evaluation. No I/O, so the whole matrix is unit-testable.
 */
export function evaluateControlPolicy(
  rules: ControlPolicyRule[],
  query: ControlPolicyQuery
): ControlDecision {
  const matched = rules.filter((rule) => ruleAppliesTo(rule, query));
  const contributions: PolicyContribution[] = [];

  let requiredApprovals = 0;
  let requiresStepUp = false;
  let exceptionAllowed = false;
  let riskCategory: string = "routine";
  let maxAmountPesewa: number | null = null;
  let dailyCumulativeLimitPesewa: number | null = null;
  let blockReason: string | null = null;

  const blockWith = (reason: string) => {
    if (!blockReason) blockReason = reason;
  };

  for (const rule of matched) {
    if (rule.requiredApprovals > requiredApprovals) {
      requiredApprovals = rule.requiredApprovals;
      contributions.push({
        ruleId: rule.id,
        version: rule.version,
        scopeType: rule.scopeType,
        dimension: "requiredApprovals",
        value: String(rule.requiredApprovals),
      });
    }
    if (rule.requireStepUp && !requiresStepUp) {
      requiresStepUp = true;
      contributions.push({
        ruleId: rule.id,
        version: rule.version,
        scopeType: rule.scopeType,
        dimension: "requireStepUp",
        value: "true",
      });
    }
    if (rule.allowSingleAdministratorException) exceptionAllowed = true;
    const nextCategory = strictestCategory(riskCategory, rule.riskCategory);
    if (nextCategory !== riskCategory) {
      riskCategory = nextCategory;
      contributions.push({
        ruleId: rule.id,
        version: rule.version,
        scopeType: rule.scopeType,
        dimension: "riskCategory",
        value: nextCategory,
      });
    }
    if (rule.maxAmountPesewa !== null) {
      maxAmountPesewa =
        maxAmountPesewa === null ? rule.maxAmountPesewa : Math.min(maxAmountPesewa, rule.maxAmountPesewa);
      if (query.amountPesewa > rule.maxAmountPesewa) blockWith("amount_above_policy_ceiling");
    }
    if (rule.dailyCumulativeLimitPesewa !== null) {
      dailyCumulativeLimitPesewa =
        dailyCumulativeLimitPesewa === null
          ? rule.dailyCumulativeLimitPesewa
          : Math.min(dailyCumulativeLimitPesewa, rule.dailyCumulativeLimitPesewa);
      const spent = query.dailySpentPesewa;
      if (spent === null || spent === undefined) {
        blockWith("daily_limit_unverifiable");
      } else if (spent + query.amountPesewa > rule.dailyCumulativeLimitPesewa) {
        blockWith("daily_limit_exceeded");
      }
    }
  }

  if (query.amountPesewa < 0) blockWith("negative_amount");

  // The mandatory floor. An empty policy table means "the owner has not chosen
  // an amount ceiling", never "separation of duties is off".
  if (requiresIndependentApproval(query.operation)) {
    requiredApprovals = Math.max(requiredApprovals, 1);
    requiresStepUp = true;
    contributions.push({
      ruleId: "baseline:mandatory-approval",
      version: 1,
      scopeType: "tenant",
      dimension: "requiredApprovals",
      value: String(requiredApprovals),
    });
  }

  const needsSecondPerson = requiredApprovals > 0;
  const singleAdministratorException =
    needsSecondPerson && !query.secondAdministratorAvailable && exceptionAllowed;
  if (needsSecondPerson && !query.secondAdministratorAvailable && !exceptionAllowed) {
    blockWith("second_administrator_unavailable");
  }

  const requiresApproval = needsSecondPerson && query.secondAdministratorAvailable;
  const blocked = blockReason !== null;

  return {
    allowed: !blocked,
    blocked,
    blockReason,
    blockMessage: blockReason ? BLOCK_MESSAGES[blockReason] ?? null : null,
    requiresApproval,
    requiredApprovals,
    requiresStepUp,
    singleAdministratorException,
    riskCategory,
    maxAmountPesewa,
    dailyCumulativeLimitPesewa,
    policyVersionIds: matched.map((rule) => rule.id),
    contributions,
  };
}

export const BLOCK_MESSAGES: Record<string, string> = {
  amount_above_policy_ceiling:
    "This amount is above the ceiling configured for this operation. Split it or ask the owner to change the policy.",
  daily_limit_exceeded:
    "This amount would exceed the daily limit configured for this operation.",
  daily_limit_unverifiable:
    "The daily total for this operation could not be verified, so the policy blocks it. Try again once the ledger is reachable.",
  second_administrator_unavailable:
    "This operation needs a second administrator, and no other active administrator is available.",
  negative_amount: "The amount must be greater than zero.",
};

export function serializePolicyVersionIds(ids: string[]): string | null {
  return ids.length > 0 ? JSON.stringify(ids) : null;
}

export function parsePolicyVersionIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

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

  return db.$transaction(async (tx) => {
    const latest = await tx.financialControlPolicy.findFirst({
      where: { tenantId: draft.tenantId, operation: draft.operation, scopeKey },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const version = (latest?.version ?? 0) + 1;

    await tx.financialControlPolicy.updateMany({
      where: { tenantId: draft.tenantId, operation: draft.operation, scopeKey, status: "active" },
      data: { status: "superseded", effectiveTo: effectiveFrom },
    });

    const created = await tx.financialControlPolicy.create({
      data: {
        tenantId: draft.tenantId,
        operation: draft.operation,
        scopeType: draft.scopeType,
        scopeId: draft.scopeId ?? null,
        scopeKey,
        riskCategory: draft.riskCategory ?? "routine",
        version,
        status: "active",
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
      action: "finance.control_policy_changed",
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
