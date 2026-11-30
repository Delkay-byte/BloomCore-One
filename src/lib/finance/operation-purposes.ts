/**
 * Pure operation-to-step-up-purpose map.
 *
 * Kept free of database imports so a client component can translate an approval
 * row into the correct step-up purpose without pulling the Prisma adapter into
 * the browser bundle. `tests/money-operation-registry.test.ts` proves that this
 * map agrees with the authoritative money-operation registry.
 */
export const FINANCIAL_OPERATION_STEP_UP_PURPOSE: Record<string, string | null> = {
  "susu.withdrawal": "susu.withdrawal",
  "susu.withdrawal.reverse": "susu.withdrawal.reverse",
  "susu.contribution.reverse": "susu.contribution.reverse",
  "susu.remittance.reverse": "susu.remittance.reverse",
  "susu.commission.reverse": "susu.commission.reverse",
  "finance.daily_account.correct": "finance.daily_account.correct",
  "branch.transfer.create": "finance.branch_transfer.create",
  "branch.transfer.approve": "finance.branch_transfer.approve",
  "branch.balance.declare": "finance.branch_balance.declare",
  "finance.reconciliation.adjust": "finance.reconciliation.adjust",
};
