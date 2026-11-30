import { FINANCIAL_OPERATIONS, type FinancialOperation } from "./control-policy";
import type { StepUpPurpose } from "@/lib/security/step-up";
import { FINANCIAL_OPERATION_STEP_UP_PURPOSE } from "./operation-purposes";

function purpose(operation: FinancialOperation): StepUpPurpose | null {
  return FINANCIAL_OPERATION_STEP_UP_PURPOSE[operation] as StepUpPurpose | null;
}

/**
 * Inventory of every operation that can move or rewrite money.
 *
 * One row per `FinancialOperation`. The registry is the single place that
 * answers, for an operation: who may apply it, which step-up it needs, whether
 * the approval dispatcher can carry it end to end, what happens when an
 * approval expires, and what goes wrong if the control is missing.
 *
 * `approvalExecutable: false` is a deliberate, visible gap: such an operation
 * can be put under a policy, but a second administrator cannot yet apply it
 * from the approvals screen. Those rows must stay honest in the scorecard.
 */
export interface MoneyOperation {
  operation: FinancialOperation;
  label: string;
  /** Module(s) the applying administrator must hold. */
  module: "susu" | "momo" | "susu+momo";
  /** File that owns the posting. */
  owner: string;
  /** Step-up purpose the poster must claim, or null when the path has none yet. */
  stepUpPurpose: StepUpPurpose | null;
  /** True only when the approval action can execute it from end to end. */
  approvalExecutable: boolean;
  /** Expiry behaviour. Every operation expires; a new request is needed. */
  expiry: "expire_to_pending_new_request";
  /** Consequence of posting it with no second control. */
  riskIfUncontrolled: string;
}

export const MONEY_OPERATIONS: Record<FinancialOperation, MoneyOperation> = {
  "susu.withdrawal": {
    operation: "susu.withdrawal",
    label: "Susu withdrawal",
    module: "susu+momo",
    owner: "src/lib/actions/susu-withdrawal.actions.ts",
    stepUpPurpose: purpose("susu.withdrawal"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "One administrator can pay out a customer balance, or inflate the commission taken from it.",
  },
  "susu.withdrawal.reverse": {
    operation: "susu.withdrawal.reverse",
    label: "Susu withdrawal reversal",
    module: "susu",
    owner: "src/lib/actions/financial-reversal.actions.ts",
    stepUpPurpose: purpose("susu.withdrawal.reverse"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "One administrator can erase a payout from the ledger without a second signature.",
  },
  "susu.contribution.reverse": {
    operation: "susu.contribution.reverse",
    label: "Susu contribution reversal",
    module: "susu",
    owner: "src/lib/actions/financial-reversal.actions.ts",
    stepUpPurpose: purpose("susu.contribution.reverse"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "One administrator can remove a customer deposit and make the day look short.",
  },
  "susu.remittance.reverse": {
    operation: "susu.remittance.reverse",
    label: "Collector remittance reversal",
    module: "susu",
    owner: "src/lib/actions/susu-collector.actions.ts",
    stepUpPurpose: purpose("susu.remittance.reverse"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "One administrator can undo a collector handover, hiding cash collected from customers.",
  },
  "susu.commission.reverse": {
    operation: "susu.commission.reverse",
    label: "Commission reversal",
    module: "susu",
    owner: "src/lib/actions/commission-reversal.actions.ts",
    stepUpPurpose: purpose("susu.commission.reverse"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "Commission already earned can be reversed without a second signature.",
  },
  "finance.daily_account.correct": {
    operation: "finance.daily_account.correct",
    label: "Daily account correction",
    module: "susu",
    owner: "src/lib/actions/daily-account.actions.ts",
    stepUpPurpose: purpose("finance.daily_account.correct"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "One administrator can rewrite the day's cash and float figures after the close.",
  },
  "branch.transfer.create": {
    operation: "branch.transfer.create",
    label: "Branch transfer request",
    module: "susu",
    owner: "src/lib/actions/branch-transfer.actions.ts",
    stepUpPurpose: purpose("branch.transfer.create"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "A branch can move float out without the receiving branch or the owner seeing it first.",
  },
  "branch.transfer.approve": {
    operation: "branch.transfer.approve",
    label: "Branch transfer approval",
    module: "susu",
    owner: "src/lib/actions/branch-transfer.actions.ts",
    stepUpPurpose: purpose("branch.transfer.approve"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "A transfer is completed by the same person who requested it.",
  },
  "finance.reconciliation.adjust": {
    operation: "finance.reconciliation.adjust",
    label: "Reconciliation adjustment",
    module: "susu",
    owner: "src/lib/actions/susu-reconciliation.actions.ts",
    stepUpPurpose: purpose("finance.reconciliation.adjust"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "A reconciliation difference can be written off and linked to a correction without independent review.",
  },
  "branch.balance.declare": {
    operation: "branch.balance.declare",
    label: "Branch balance declaration",
    module: "susu",
    owner: "src/lib/actions/branch-transfer.actions.ts",
    stepUpPurpose: purpose("branch.balance.declare"),
    approvalExecutable: true,
    expiry: "expire_to_pending_new_request",
    riskIfUncontrolled:
      "A branch can declare a float position that nobody else has verified.",
  },
};

/** Every operation in the registry, in a stable order. */
export function listMoneyOperations(): MoneyOperation[] {
  return FINANCIAL_OPERATIONS.map((operation) => MONEY_OPERATIONS[operation]);
}

/** Operations a second administrator can actually apply from the approvals screen. */
export function executableApprovalOperations(): FinancialOperation[] {
  return FINANCIAL_OPERATIONS.filter(
    (operation) => MONEY_OPERATIONS[operation].approvalExecutable
  );
}

/**
 * Operations that a policy can cover but that the approval dispatcher cannot
 * yet apply. Reported honestly rather than silently claimed as covered.
 */
export function pendingApprovalOperations(): FinancialOperation[] {
  return FINANCIAL_OPERATIONS.filter(
    (operation) => !MONEY_OPERATIONS[operation].approvalExecutable
  );
}
