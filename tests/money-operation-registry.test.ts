/**
 * Phase 1 C4 — the money-operation inventory is complete and truthful.
 *
 * A registry rots silently unless something checks it against the code. These
 * tests read the approval dispatcher and the step-up purpose list from disk as
 * text and refuse a registry that claims coverage the code does not have.
 */

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FINANCIAL_OPERATIONS,
  MAX_REQUIRED_APPROVALS,
  type FinancialOperation,
} from "@/lib/finance/control-policy";
import {
  MONEY_OPERATIONS,
  executableApprovalOperations,
  listMoneyOperations,
  pendingApprovalOperations,
} from "@/lib/finance/money-operations";
import { STEP_UP_PURPOSES } from "@/lib/security/step-up";
import { FINANCIAL_OPERATION_STEP_UP_PURPOSE } from "@/lib/finance/operation-purposes";
import { FINANCIAL_APPROVAL_TTL_MS } from "@/lib/security/dual-control";

const ROOT = process.cwd();
const DISPATCHER = path.join(
  ROOT,
  "src/lib/actions/financial-approval.actions.ts"
);
const dispatcherSource = readFileSync(DISPATCHER, "utf8");

describe("money operation inventory", () => {
  it("covers every controlled operation exactly once", () => {
    const registered = Object.keys(MONEY_OPERATIONS).sort();
    expect(registered).toEqual([...FINANCIAL_OPERATIONS].sort());
    expect(listMoneyOperations()).toHaveLength(FINANCIAL_OPERATIONS.length);
    for (const operation of FINANCIAL_OPERATIONS) {
      expect(MONEY_OPERATIONS[operation].operation).toBe(operation);
      expect(MONEY_OPERATIONS[operation].label.length).toBeGreaterThan(3);
      expect(MONEY_OPERATIONS[operation].riskIfUncontrolled.length).toBeGreaterThan(20);
    }
  });

  it("names an owning file that exists", () => {
    for (const entry of listMoneyOperations()) {
      const absolute = path.join(ROOT, entry.owner);
      expect(existsSync(absolute), `missing owner for ${entry.operation}: ${entry.owner}`).toBe(
        true
      );
    }
  });

  it("only records a step-up purpose that the security layer knows", () => {
    const purposes = new Set<string>(STEP_UP_PURPOSES);
    for (const entry of listMoneyOperations()) {
      if (entry.stepUpPurpose === null) continue;
      expect(purposes.has(entry.stepUpPurpose), entry.operation).toBe(true);
    }
  });

  it("keeps the browser-safe purpose map equal to the registry", () => {
    for (const entry of listMoneyOperations()) {
      expect(FINANCIAL_OPERATION_STEP_UP_PURPOSE[entry.operation], entry.operation).toBe(
        entry.stepUpPurpose
      );
    }
  });

  it("claims executable approvals only where the dispatcher implements them", () => {
    for (const operation of FINANCIAL_OPERATIONS) {
      const handled = dispatcherSource.includes(`approval.action === "${operation}"`);
      expect(MONEY_OPERATIONS[operation].approvalExecutable, operation).toBe(handled);
    }
  });

  it("reports no operation that a second administrator cannot apply", () => {
    // Phase 2 closed the four FD-1 gaps: every registered operation now has a
    // dispatcher path through its owning action.
    expect(pendingApprovalOperations()).toEqual([]);
    expect(executableApprovalOperations()).toHaveLength(FINANCIAL_OPERATIONS.length);
  });

  it("expires every approval and never asks for more than one approver", () => {
    expect(FINANCIAL_APPROVAL_TTL_MS).toBeGreaterThan(0);
    expect(MAX_REQUIRED_APPROVALS).toBe(1);
    for (const entry of listMoneyOperations()) {
      expect(entry.expiry).toBe("expire_to_pending_new_request");
    }
    // The decision path must consult the expiry, not just store it.
    const dualControl = readFileSync(
      path.join(ROOT, "src/lib/security/dual-control.ts"),
      "utf8"
    );
    expect(dualControl).toContain("expiresAt.getTime() <= Date.now()");
    expect(dualControl).toContain("consumeFinancialApproval");
  });

  it("keeps the module requirement explicit for each operation", () => {
    const modules = new Set(["susu", "momo", "susu+momo"]);
    for (const entry of listMoneyOperations()) {
      expect(modules.has(entry.module)).toBe(true);
    }
    expect(MONEY_OPERATIONS["susu.withdrawal" as FinancialOperation].module).toBe("susu+momo");
  });
});
