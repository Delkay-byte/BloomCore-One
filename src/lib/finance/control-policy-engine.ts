// Pure financial control decision engine. No database or server imports:
// safe to bundle into client components and unit-testable in isolation.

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
  "finance.reconciliation.adjust",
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
  "finance.reconciliation.adjust": "Reconciliation adjustment",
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
  let exceptionAllowed = true;
  let matchedAny = false;
  let riskCategory: string = "routine";
  let maxAmountPesewa: number | null = null;
  let dailyCumulativeLimitPesewa: number | null = null;
  let blockReason: string | null = null;

  const blockWith = (reason: string) => {
    if (!blockReason) blockReason = reason;
  };

  for (const rule of matched) {
    matchedAny = true;
    if (!rule.allowSingleAdministratorException) exceptionAllowed = false;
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
    needsSecondPerson &&
    !query.secondAdministratorAvailable &&
    matchedAny &&
    exceptionAllowed;
  if (needsSecondPerson && !query.secondAdministratorAvailable && !singleAdministratorException) {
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
