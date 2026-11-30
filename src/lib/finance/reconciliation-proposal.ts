/**
 * Pure helper for the reconciliation adjustment proposal screen.
 *
 * It derives the proposed correction from a server-held reconciliation line.
 * The browser never supplies an authoritative balance: only the reason and
 * evidence are user-authored. The action revalidates the same source records.
 */
export interface ProposalSourceLine {
  entityType: string;
  entityId: string;
  expectedAmount: number | null;
  declaredAmount: number | null;
}

export interface ReconciliationProposalDraft {
  adjustmentType: string;
  referenceType: string;
  referenceId: string;
  declaredAmount: number;
  correctedAmount: number;
}

const ENTITY_MAP: Record<string, { adjustmentType: string; referenceType: string }> = {
  CollectorRemittance: { adjustmentType: "remittance_reversal", referenceType: "CollectorRemittance" },
  collector_remittance: { adjustmentType: "remittance_reversal", referenceType: "CollectorRemittance" },
  DailyAccount: { adjustmentType: "daily_account_correction", referenceType: "DailyAccount" },
  daily_account: { adjustmentType: "daily_account_correction", referenceType: "DailyAccount" },
  Contribution: { adjustmentType: "contribution_reversal", referenceType: "Contribution" },
  contribution: { adjustmentType: "contribution_reversal", referenceType: "Contribution" },
  Withdrawal: { adjustmentType: "withdrawal_adjustment", referenceType: "Withdrawal" },
  withdrawal: { adjustmentType: "withdrawal_adjustment", referenceType: "Withdrawal" },
  BranchTransfer: { adjustmentType: "other", referenceType: "BranchTransfer" },
  branch_transfer: { adjustmentType: "other", referenceType: "BranchTransfer" },
};

export function proposalFromLine(
  line: ProposalSourceLine
): ReconciliationProposalDraft | null {
  const source = ENTITY_MAP[line.entityType];
  if (!source || !line.entityId) return null;
  if (line.declaredAmount === null || line.expectedAmount === null) return null;
  return {
    adjustmentType: source.adjustmentType,
    referenceType: source.referenceType,
    referenceId: line.entityId,
    declaredAmount: line.declaredAmount,
    correctedAmount: line.expectedAmount,
  };
}
