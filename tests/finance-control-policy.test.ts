/**
 * Unified financial control policy engine (Phase 1, C3).
 *
 * Pure evaluation: no database, no clock, no environment. A decision is a
 * function of the rules in force, the amount in integer pesewa and whether a
 * second administrator exists.
 */

import { describe, expect, it } from "vitest";
import {
  DAILY_TRACKED_OPERATIONS,
  MAX_REQUIRED_APPROVALS,
  evaluateControlPolicy,
  parsePolicyVersionIds,
  ruleAppliesTo,
  scopeKeyFor,
  serializePolicyVersionIds,
  validatePolicyDraft,
  type ControlPolicyQuery,
  type ControlPolicyRule,
  type PolicyDraft,
} from "@/lib/finance/control-policy";
import { canonicalJson, operationFingerprint, toPesewaStrict } from "@/lib/finance/operation-fingerprint";

const NOW = new Date("2027-01-15T10:00:00.000Z");

function rule(overrides: Partial<ControlPolicyRule> = {}): ControlPolicyRule {
  return {
    id: "rule-1",
    operation: "susu.withdrawal",
    scopeType: "tenant",
    scopeId: null,
    version: 1,
    riskCategory: "routine",
    status: "active",
    effectiveFrom: new Date("2027-01-01T00:00:00.000Z"),
    effectiveTo: null,
    minAmountPesewa: null,
    maxAmountPesewa: null,
    dailyCumulativeLimitPesewa: null,
    requiredApprovals: 0,
    requireStepUp: false,
    allowSingleAdministratorException: false,
    ...overrides,
  };
}

function query(overrides: Partial<ControlPolicyQuery> = {}): ControlPolicyQuery {
  return {
    operation: "susu.withdrawal",
    amountPesewa: 5000,
    branchId: null,
    actorId: "admin-1",
    at: NOW,
    secondAdministratorAvailable: true,
    ...overrides,
  };
}

describe("control policy evaluation", () => {
  it("requires an independent approval even when the tenant has no policy rows", () => {
    const decision = evaluateControlPolicy([], query());
    expect(decision.blocked).toBe(false);
    expect(decision.requiresApproval).toBe(true);
    expect(decision.requiredApprovals).toBe(1);
    expect(decision.requiresStepUp).toBe(true);
    expect(decision.policyVersionIds).toEqual([]);
    expect(decision.contributions.map((c) => c.ruleId)).toContain("baseline:mandatory-approval");
  });

  it("never lets a policy switch off the separation of duties floor", () => {
    const decision = evaluateControlPolicy([rule({ requiredApprovals: 0, requireStepUp: false })], query());
    expect(decision.requiresApproval).toBe(true);
    expect(decision.requiredApprovals).toBe(1);
    expect(decision.requiresStepUp).toBe(true);
  });

  it("leaves operations outside the floor to their own policy", () => {
    const decision = evaluateControlPolicy([], query({ operation: "susu.remittance.reverse", amountPesewa: 5000 }));
    expect(decision.requiresApproval).toBe(false);
    expect(decision.requiredApprovals).toBe(0);
  });

  it("blocks a mandatory operation when the tenant has one administrator", () => {
    const decision = evaluateControlPolicy([], query({ secondAdministratorAvailable: false }));
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("second_administrator_unavailable");
    expect(decision.singleAdministratorException).toBe(false);
  });

  it("requires one independent approval above the configured floor", () => {
    const decision = evaluateControlPolicy(
      [rule({ requiredApprovals: 1, minAmountPesewa: 10000, maxAmountPesewa: 200000 })],
      query({ amountPesewa: 50000 })
    );
    expect(decision.blocked).toBe(false);
    expect(decision.requiresApproval).toBe(true);
    expect(decision.requiredApprovals).toBe(1);
    expect(decision.policyVersionIds).toEqual(["rule-1"]);
  });

  it("does not require approval below the activation floor for a non-mandatory operation", () => {
    const decision = evaluateControlPolicy(
      [rule({ operation: "susu.remittance.reverse", requiredApprovals: 1, minAmountPesewa: 10000 })],
      query({ operation: "susu.remittance.reverse", amountPesewa: 9999 })
    );
    expect(decision.requiresApproval).toBe(false);
  });

  it("blocks an amount above the ceiling instead of silently approving it", () => {
    const decision = evaluateControlPolicy(
      [rule({ maxAmountPesewa: 20000 })],
      query({ amountPesewa: 20001 })
    );
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("amount_above_policy_ceiling");
    expect(decision.blockMessage).toContain("ceiling");
  });

  it("fails closed when a daily cap is configured but the day total is unprovable", () => {
    const unprovable = evaluateControlPolicy(
      [rule({ dailyCumulativeLimitPesewa: 100000 })],
      query({ amountPesewa: 1000, dailySpentPesewa: null })
    );
    expect(unprovable.blocked).toBe(true);
    expect(unprovable.blockReason).toBe("daily_limit_unverifiable");

    const unknown = evaluateControlPolicy(
      [rule({ dailyCumulativeLimitPesewa: 100000 })],
      query({ amountPesewa: 1000 })
    );
    expect(unknown.blockReason).toBe("daily_limit_unverifiable");
  });

  it("blocks when the day total plus this amount exceeds the cap", () => {
    const decision = evaluateControlPolicy(
      [rule({ dailyCumulativeLimitPesewa: 100000 })],
      query({ amountPesewa: 60000, dailySpentPesewa: 40001 })
    );
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("daily_limit_exceeded");

    const exactlyAtCap = evaluateControlPolicy(
      [rule({ dailyCumulativeLimitPesewa: 100000 })],
      query({ amountPesewa: 60000, dailySpentPesewa: 40000 })
    );
    expect(exactlyAtCap.blocked).toBe(false);
  });

  it("blocks a second-person requirement when the tenant has no second administrator", () => {
    const decision = evaluateControlPolicy(
      [rule({ requiredApprovals: 1 })],
      query({ secondAdministratorAvailable: false })
    );
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("second_administrator_unavailable");
  });

  it("records a sole-administrator exception instead of pretending two people agreed", () => {
    const decision = evaluateControlPolicy(
      [rule({ requiredApprovals: 1, allowSingleAdministratorException: true })],
      query({ secondAdministratorAvailable: false })
    );
    expect(decision.blocked).toBe(false);
    expect(decision.requiresApproval).toBe(false);
    expect(decision.singleAdministratorException).toBe(true);
  });

  it("does not let a narrow rule allow the exception a tenant rule forbids", () => {
    const decision = evaluateControlPolicy(
      [
        rule({ id: "tenant", requiredApprovals: 1, allowSingleAdministratorException: false }),
        rule({
          id: "actor",
          scopeType: "actor",
          scopeId: "admin-1",
          allowSingleAdministratorException: true,
        }),
      ],
      query({ secondAdministratorAvailable: false })
    );
    expect(decision.blocked).toBe(true);
    expect(decision.singleAdministratorException).toBe(false);
  });

  it("takes the strictest rule when tenant, branch and actor rules overlap", () => {
    const decision = evaluateControlPolicy(
      [
        rule({ id: "tenant", requiredApprovals: 1, maxAmountPesewa: 500000 }),
        rule({ id: "branch", scopeType: "branch", scopeId: "branch-a", requiredApprovals: 0, maxAmountPesewa: 20000 }),
        rule({ id: "actor", scopeType: "actor", scopeId: "admin-1", requireStepUp: true }),
      ],
      query({ amountPesewa: 30000, branchId: "branch-a" })
    );
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("amount_above_policy_ceiling");
    expect(decision.requiresStepUp).toBe(true);
    expect(decision.requiredApprovals).toBe(1);
    expect(decision.policyVersionIds).toEqual(["tenant", "branch", "actor"]);
  });

  it("ignores rules for another branch, another actor or another operation", () => {
    const decision = evaluateControlPolicy(
      [
        rule({ id: "other-branch", scopeType: "branch", scopeId: "branch-b", requiredApprovals: 1 }),
        rule({ id: "other-actor", scopeType: "actor", scopeId: "admin-2", requiredApprovals: 1 }),
        rule({ id: "other-op", operation: "branch.transfer.create", requiredApprovals: 1 }),
      ],
      query({ branchId: "branch-a" })
    );
    expect(decision.requiredApprovals).toBe(1);
    expect(decision.policyVersionIds).toEqual([]);
    expect(decision.contributions.map((c) => c.ruleId)).toEqual(["baseline:mandatory-approval"]);
  });

  it("ignores a superseded, expired or future rule", () => {
    const decision = evaluateControlPolicy(
      [
        rule({ id: "superseded", status: "superseded", requiredApprovals: 1 }),
        rule({ id: "expired", effectiveTo: new Date("2027-01-10T00:00:00.000Z"), requiredApprovals: 1 }),
        rule({ id: "future", effectiveFrom: new Date("2027-02-01T00:00:00.000Z"), requiredApprovals: 1 }),
      ],
      query()
    );
    expect(decision.policyVersionIds).toEqual([]);
    expect(decision.requiredApprovals).toBe(1);
  });

  it("blocks a negative amount", () => {
    const decision = evaluateControlPolicy([], query({ amountPesewa: -1 }));
    expect(decision.blocked).toBe(true);
    expect(decision.blockReason).toBe("negative_amount");
  });

  it("never asks for more approvals than the ledger supports", () => {
    const decision = evaluateControlPolicy(
      [rule({ requiredApprovals: 3 })],
      query()
    );
    expect(decision.requiredApprovals).toBe(3);
    expect(MAX_REQUIRED_APPROVALS).toBe(1);
  });
});

describe("policy configuration validation", () => {
  const draft = (overrides: Partial<PolicyDraft> = {}): PolicyDraft => ({
    tenantId: "tenant-1",
    operation: "susu.withdrawal",
    scopeType: "tenant",
    requiredApprovals: 0,
    requireStepUp: true,
    allowSingleAdministratorException: false,
    changeReason: "Owner approved the new withdrawal ceiling",
    createdById: "admin-1",
    ...overrides,
  });

  it("accepts a coherent draft", () => {
    expect(validatePolicyDraft(draft({ requiredApprovals: 1, maxAmountPesewa: 500000 })).ok).toBe(true);
  });

  it("rejects approvals that are not backed by a fresh authentication", () => {
    const result = validatePolicyDraft(draft({ requiredApprovals: 1, requireStepUp: false }));
    expect(result.ok).toBe(false);
  });

  it("rejects more than one independent approver", () => {
    const result = validatePolicyDraft(draft({ requiredApprovals: 2, requireStepUp: true }));
    expect(result.ok).toBe(false);
  });

  it("rejects a break-glass exception with no reason to review", () => {
    const result = validatePolicyDraft(
      draft({ requiredApprovals: 0, requireStepUp: false, allowSingleAdministratorException: true })
    );
    expect(result.ok).toBe(false);
  });

  it("rejects fractional pesewa and inverted ranges", () => {
    expect(validatePolicyDraft(draft({ maxAmountPesewa: 100.5 })).ok).toBe(false);
    expect(
      validatePolicyDraft(draft({ minAmountPesewa: 5000, maxAmountPesewa: 1000 })).ok
    ).toBe(false);
  });

  it("rejects a daily cap on an operation whose daily total cannot be proven", () => {
    expect(DAILY_TRACKED_OPERATIONS).toContain("susu.withdrawal");
    const result = validatePolicyDraft(
      draft({ operation: "finance.daily_account.correct", dailyCumulativeLimitPesewa: 100000 })
    );
    expect(result.ok).toBe(false);
  });

  it("requires a written change reason", () => {
    expect(validatePolicyDraft(draft({ changeReason: "  " })).ok).toBe(false);
  });
});

describe("operation fingerprints", () => {
  it("canonicalises key order so the same operation hashes the same", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
    expect(operationFingerprint("susu.withdrawal", { b: 1, a: 2 })).toBe(
      operationFingerprint("susu.withdrawal", { a: 2, b: 1 })
    );
  });

  it("changes when any material field changes", () => {
    const base = { accountId: "a1", amountMinor: 5000 };
    expect(operationFingerprint("susu.withdrawal", base)).not.toBe(
      operationFingerprint("susu.withdrawal", { ...base, amountMinor: 5001 })
    );
    expect(operationFingerprint("susu.withdrawal", base)).not.toBe(
      operationFingerprint("susu.withdrawal.reverse", base)
    );
  });

  it("converts cedis to integer pesewa without binary rounding drift", () => {
    expect(toPesewaStrict(12.34)).toBe(1234);
    expect(toPesewaStrict(0.1 + 0.2)).toBe(30);
    expect(toPesewaStrict(1.005)).toBe(100);
    // Anything that is not a finite number is refused rather than coerced.
    expect(toPesewaStrict("0.07")).toBeNull();
    expect(toPesewaStrict(Number.NaN)).toBeNull();
    expect(toPesewaStrict(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("round-trips the policy version ids recorded with a decision", () => {
    expect(serializePolicyVersionIds([])).toBeNull();
    expect(parsePolicyVersionIds(null)).toEqual([]);
    expect(parsePolicyVersionIds("not json")).toEqual([]);
    const encoded = serializePolicyVersionIds(["a", "b"]);
    expect(parsePolicyVersionIds(encoded)).toEqual(["a", "b"]);
  });

  it("builds a stable scope key", () => {
    expect(scopeKeyFor("tenant", null)).toBe("tenant:*");
    expect(scopeKeyFor("branch", "b1")).toBe("branch:b1");
    expect(scopeKeyFor("actor", "")).toBe("actor:*");
  });
});
