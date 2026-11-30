import { describe, expect, it } from "vitest";
import { proposalFromLine } from "@/lib/finance/reconciliation-proposal";
import type { ReconciliationLineView } from "@/lib/actions/susu-reconciliation.actions";

function line(overrides: Partial<ReconciliationLineView> = {}): ReconciliationLineView {
  return {
    id: "line-1",
    sessionId: "session-1",
    fingerprint: "fp-1",
    revision: 1,
    branchId: "branch-1",
    collectorId: null,
    entityType: "CollectorRemittance",
    entityId: "remittance-1",
    expectedAmount: 100,
    declaredAmount: 80,
    physicalAmount: null,
    receivedAmount: null,
    verifiedAmount: null,
    variance: -20,
    status: "shortfall",
    statusLabel: "Shortfall",
    severity: "high",
    reason: null,
    metadata: null,
    reviewedAt: null,
    reviewedById: null,
    exceptionCaseId: null,
    lastSeenAt: new Date("2026-11-30T00:00:00Z"),
    createdAt: new Date("2026-11-30T00:00:00Z"),
    ...overrides,
  };
}

describe("reconciliation proposal source binding", () => {
  it("uses server-held line values and a supported reference type", () => {
    const proposal = proposalFromLine(line());
    expect(proposal).toEqual({
      adjustmentType: "remittance_reversal",
      referenceType: "CollectorRemittance",
      referenceId: "remittance-1",
      declaredAmount: 80,
      correctedAmount: 100,
    });
  });

  it("binds a snake_case collector remittance line to the real record", () => {
    const proposal = proposalFromLine(
      line({
        entityType: "collector_remittance",
        entityId: "qa-demo-tenant-remittance-004",
        declaredAmount: 180,
        expectedAmount: 230,
        variance: 50,
      })
    );
    expect(proposal).toEqual({
      adjustmentType: "remittance_reversal",
      referenceType: "CollectorRemittance",
      referenceId: "qa-demo-tenant-remittance-004",
      declaredAmount: 180,
      correctedAmount: 230,
    });
  });

  it("refuses an unsupported source entity", () => {
    expect(proposalFromLine(line({ entityType: "UnknownSource" }))).toBeNull();
  });
});
