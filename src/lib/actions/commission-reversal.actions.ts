"use server";

import { db } from "@/lib/db";
import { requireTenantAdminSusu } from "@/lib/tenant";
import { createAuditLogTx } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { getAdminSession } from "@/lib/auth";
import { claimStepUpGrant, StepUpDeniedError, stepUpSessionBinding } from "@/lib/security/step-up";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import {
  consumeFinancialApproval,
  decideDualControl,
  recordSingleAdministratorExceptionTx,
  type ApprovalContext,
} from "@/lib/security/dual-control";
import { resolveControlDecision, serializePolicyVersionIds } from "@/lib/finance/control-policy";
import { operationFingerprint, toPesewaStrict } from "@/lib/finance/operation-fingerprint";

/**
 * Workstream A: commission reversal is a controlled money operation.
 *
 * The original commission is never edited or deleted. A second administrator
 * (or the audited sole-administrator exception) authorises a compensating
 * negative commission, and the original row is marked reversed. The request,
 * the approval and the ledger effect are bound to the same payload hash.
 */

export interface CommissionReversalResponse {
  success: boolean;
  error?: string;
  reversalId?: string;
  requiresApproval?: boolean;
  approvalId?: string;
}

const DENIED = "Commission not found.";

export interface CommissionReversalCandidate {
  id: string;
  accountId: string;
  accountNumber: string;
  cycleId: string;
  branchId: string | null;
  amountPesewa: number;
  basis: string;
  createdAt: string;
}

/** Read-only tenant-scoped source list for the commission reversal screen. */
export async function listCommissionsForReversal(): Promise<CommissionReversalCandidate[]> {
  const ctx = await requireTenantAdminSusu();
  const rows = await db.commission.findMany({
    where: { tenantId: ctx.tenantId, reversalOfId: null, reversedAt: null },
    include: {
      account: { select: { id: true, accountId: true, branchId: true, tenantId: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return rows
    .filter((row) => row.account.tenantId === ctx.tenantId)
    .map((row) => ({
      id: row.id,
      accountId: row.accountId,
      accountNumber: row.account.accountId,
      cycleId: row.cycleId,
      branchId: row.branchId ?? row.account.branchId ?? null,
      amountPesewa: Math.round(Number(row.amount) * 100),
      basis: row.basis,
      createdAt: row.createdAt.toISOString(),
    }));
}

export async function reverseCommission(input: {
  commissionId: string;
  reason: string;
  stepUpToken?: string;
  approvalId?: string;
}): Promise<CommissionReversalResponse> {
  const ctx = await requireTenantAdminSusu();
  const session = await getAdminSession();

  const reason = input.reason?.trim() ?? "";
  if (reason.length < 10 || reason.length > 500) {
    return { success: false, error: "Enter a reversal reason of at least 10 characters." };
  }

  const rate = await consumeRateLimit("finance:reversal", ctx.userId, RATE_LIMITS.financeMutation);
  if (!rate.allowed) {
    return { success: false, error: "Too many correction requests. Please wait." };
  }

  const original = await db.commission.findFirst({
    where: { id: input.commissionId, tenantId: ctx.tenantId },
    include: { account: { select: { id: true, branchId: true, tenantId: true } } },
  });
  if (!original || original.account.tenantId !== ctx.tenantId) {
    return { success: false, error: DENIED };
  }
  if (original.reversalOfId) {
    return { success: false, error: "A reversal entry cannot itself be reversed." };
  }
  if (original.reversedAt) {
    return { success: false, error: "This commission has already been reversed." };
  }
  const amountMinor = toPesewaStrict(Math.abs(Number(original.amount)));
  if (amountMinor === null || amountMinor <= 0) {
    return { success: false, error: "This commission has no amount to reverse." };
  }
  const branchId = original.branchId ?? original.account.branchId ?? null;

  const control = await resolveControlDecision({
    tenantId: ctx.tenantId,
    operation: "susu.commission.reverse",
    amountPesewa: amountMinor,
    branchId,
    actorId: ctx.userId,
  });
  if (control.blocked) {
    return { success: false, error: control.blockMessage ?? control.blockReason ?? "Blocked by policy." };
  }

  const payloadHash = operationFingerprint("susu.commission.reverse", {
    commissionId: original.id,
    accountId: original.accountId,
    cycleId: original.cycleId,
    amountMinor,
    branchId,
    reason,
  });
  const approvalContext: ApprovalContext = {
    tenantId: ctx.tenantId,
    action: "susu.commission.reverse",
    targetType: "commission",
    targetId: original.id,
    scopeBranchId: branchId,
    amountMinor,
    payloadHash,
    payloadSnapshot: JSON.stringify({ commissionId: original.id, amountMinor, reason }),
    policyVersionIds: serializePolicyVersionIds(control.policyVersionIds),
    requestKey: `commission-reversal:${original.id}`,
    reason,
    requesterId: ctx.userId,
    singleAdministratorException: control.singleAdministratorException ? "allow" : "deny",
  };

  // Separation of duties is intrinsic to reversing earned money. The policy
  // may add ceilings or an owner-governed exception, but it cannot turn the
  // independent approval off.
  const dual = await decideDualControl(approvalContext, input.approvalId);
  if (dual.kind === "denied") return { success: false, error: dual.error };
  if (dual.kind === "pending") {
    return {
      success: false,
      requiresApproval: true,
      approvalId: dual.approvalId,
      error: "This commission reversal needs approval from a different administrator.",
    };
  }

  try {
    const reversal = await db.$transaction(async (tx) => {
      const grant = await claimStepUpGrant(tx, {
        token: input.stepUpToken,
        subjectType: "user",
        subjectId: ctx.userId,
        sessionId: stepUpSessionBinding(session, ctx.userId),
        purpose: "susu.commission.reverse",
        targetType: "commission",
        targetId: original.id,
        context: { amountMinor: String(amountMinor) },
      });
      if (!grant.ok) throw new StepUpDeniedError(grant.error);

      if (!dual.exceptionUsed && input.approvalId) {
        const consumed = await consumeFinancialApproval(tx, input.approvalId, {
          tenantId: ctx.tenantId,
          action: "susu.commission.reverse",
          targetId: original.id,
          actorId: ctx.userId,
          amountMinor,
          payloadHash,
          scopeBranchId: branchId,
        });
        if (!consumed) throw new Error("APPROVAL_INVALID");
      }

      // The administrator applying an independent approval is not the person
      // who requested it. Read the maker from the consumed approval so the
      // reversal record keeps true maker/approver attribution.
      const independentApproval =
        !dual.exceptionUsed && input.approvalId
          ? await tx.financialApproval.findFirst({
              where: { id: input.approvalId, tenantId: ctx.tenantId },
              select: { requestedBy: true },
            })
          : null;
      const requestedById = independentApproval?.requestedBy ?? ctx.userId;
      const approvedById = dual.exceptionUsed ? null : ctx.userId;

      const fresh = await tx.commission.findFirst({
        where: { id: original.id, tenantId: ctx.tenantId },
        select: { id: true, reversedAt: true, amount: true, branchId: true },
      });
      if (!fresh) throw new Error("COMMISSION_GONE");
      if (fresh.reversedAt) throw new Error("ALREADY_REVERSED");

      const compensating = await tx.commission.create({
        data: {
          tenantId: ctx.tenantId,
          accountId: original.accountId,
          cycleId: original.cycleId,
          branchId: fresh.branchId ?? branchId,
          amount: -Number(fresh.amount),
          basis: "reversal",
          triggeredBy: "commission_reversal",
          recordedById: ctx.userId,
          reversalOfId: original.id,
          reversalReason: reason,
        },
      });

      await tx.commission.update({
        where: { id: original.id },
        data: { reversedAt: new Date(), reversedById: ctx.userId, reversalReason: reason },
      });

      await tx.commissionReversal.create({
        data: {
          tenantId: ctx.tenantId,
          commissionId: original.id,
          accountId: original.accountId,
          cycleId: original.cycleId,
          branchId,
          amountPesewa: amountMinor,
          reason,
          status: "consumed",
          requestedById,
          approvedById,
          approvalId: input.approvalId ?? null,
          payloadHash,
          policyVersionIds: serializePolicyVersionIds(control.policyVersionIds),
          expiresAt: new Date(),
          decidedAt: new Date(),
          consumedAt: new Date(),
        },
      });

      if (dual.exceptionUsed) {
        await recordSingleAdministratorExceptionTx(tx, approvalContext);
      }

      await createAuditLogTx(tx, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        branchId,
        action: "susu.commission_reversed",
        entityType: "commission",
        entityId: original.id,
        details: {
          reversalId: compensating.id,
          reason,
          amountMinor,
          policyVersionIds: control.policyVersionIds,
          payloadHash,
          approvalId: input.approvalId ?? null,
          exceptionUsed: dual.exceptionUsed,
          makerId: requestedById,
          approverId: approvedById,
        },
      });

      return compensating;
    });

    revalidatePath("/susu/admin/contributions");
    revalidatePath("/susu/admin/history");
    revalidatePath("/susu/admin");
    return { success: true, reversalId: reversal.id };
  } catch (error) {
    if (error instanceof StepUpDeniedError) return { success: false, error: error.message };
    if (error instanceof Error && error.message === "ALREADY_REVERSED") {
      return { success: false, error: "This commission has already been reversed." };
    }
    if (error instanceof Error && error.message === "APPROVAL_INVALID") {
      return { success: false, error: "This approval is not valid for this commission." };
    }
    return { success: false, error: "The commission reversal could not be posted." };
  }
}
