"use server";

import { db } from "@/lib/db";
import { requireTenantAdminSusu } from "@/lib/tenant";
import { createAuditLogTx } from "@/lib/audit";
import {
  enqueueReceiptForTransactionTx,
  queueCustomerReceiptDelivery,
} from "@/lib/messaging/outbox";
import { revalidatePath } from "next/cache";
import { randomBytes } from "crypto";
import { formatCedi } from "@/lib/utils";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import { lockAccountForUpdate } from "@/lib/db-lock";
import { getAdminSession } from "@/lib/auth";
import {
  claimStepUpGrant,
  StepUpDeniedError,
} from "@/lib/security/step-up";
import { stepUpSessionBinding, type StepUpPurpose } from "@/lib/security/step-up";
import { resolveBranchScope, resolveWriteBranch, isBranchlessTenant } from "@/lib/branch";
import {
  consumeFinancialApproval,
  decideDualControl,
  findIndependentDomainApproval,
  recordIndependentDomainApprovalTx,
  recordSingleAdministratorExceptionTx,
  type ApprovalContext,
  type DomainApprovalEvidence,
} from "@/lib/security/dual-control";
import {
  resolveControlDecision,
  serializePolicyVersionIds,
} from "@/lib/finance/control-policy";
import { operationFingerprint } from "@/lib/finance/operation-fingerprint";

export interface ActionResponse {
  success: boolean;
  error?: string;
  data?: unknown;
  /** Set when the operation is waiting for a second administrator. */
  requiresApproval?: boolean;
  approvalId?: string;
}

/**
 * Balance = total contributions - total withdrawals (including commissions)
 */
function calculateCycleBalance(
  contributions: number,
  withdrawals: number,
  commissions: number
): number {
  return contributions - withdrawals - commissions;
}

/**
 * Today's completed withdrawal total in integer pesewa, counted from 00:00 UTC.
 *
 * A daily cap is a hard control, so an unprovable total returns `null` and the
 * policy engine fails closed rather than assuming zero has been spent.
 */
async function withdrawalsTodayPesewa(
  tenantId: string,
  branchId: string | null
): Promise<number | null> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  try {
    const aggregate = await db.withdrawal.aggregate({
      where: {
        tenantId,
        ...(branchId ? { branchId } : {}),
        status: "completed",
        createdAt: { gte: start },
      },
      _sum: { netAmount: true },
    });
    return Math.round(Number(aggregate._sum.netAmount ?? 0) * 100);
  } catch {
    return null;
  }
}

/**
 * Process a withdrawal request.
 *
 * Commission rule (unchanged):
 * - One day's contribution is deducted as commission on the FIRST withdrawal
 *   in a cycle, and resets each new cycle.
 *
 * Tenant isolation: the account must belong to the authenticated tenant, and
 * every cycle-level financial aggregate is scoped by tenantId as well.
 */
export async function processWithdrawal(params: {
  accountId: string;
  requestedAmount: number;
  notes?: string;
  idempotencyKey?: string;
  /** SEC-04: purpose-bound single-use grant from verifyPasswordAction. */
  stepUpToken?: string;
  /** Branch responsible for the payment; verified against server-side scope. */
  branchId?: string;
  /**
   * The exact reference of the operation already approved by a second
   * administrator. Used only when applying an approval, so the recomputed
   * payload fingerprint matches the approved one.
   */
  referenceIdOverride?: string;
  /** Phase 4: purpose-bound step-up for a distinct payment action. */
  stepUpPurpose?: StepUpPurpose;
  /**
   * Second-administrator approval to apply. The approval is bound to this exact
   * account, amount, branch and payload fingerprint and is consumed once.
   */
  approvalId?: string;
  /** Phase 4: payment evidence recorded on the withdrawal itself. */
  payment?: {
    requestId?: string;
    method: string;
    reference: string;
    evidenceRef?: string;
    reasonCode?: string;
    paidById?: string;
    paidAt?: Date;
    acknowledgedById?: string;
    acknowledgedAt?: Date;
  };
}): Promise<ActionResponse> {
  const ctx = await requireTenantAdminSusu();

  const {
    accountId,
    requestedAmount,
    notes,
    idempotencyKey,
    stepUpToken,
    branchId,
    stepUpPurpose,
    payment,
    approvalId,
    referenceIdOverride,
  } = params;
  const session = await getAdminSession();

  // Monetary validation: finite, positive, at most two decimal places.
  if (
    typeof requestedAmount !== "number" ||
    !Number.isFinite(requestedAmount) ||
    requestedAmount <= 0 ||
    requestedAmount > 999999.99
  ) {
    return {
      success: false,
      error: "Enter a valid withdrawal amount greater than 0",
    };
  }
  const amount = Math.round(requestedAmount * 100) / 100;
  if (Math.abs(amount - requestedAmount) > 1e-9) {
    return {
      success: false,
      error: "Withdrawal amount cannot have more than two decimal places",
    };
  }

  const rate = await consumeRateLimit(
    "finance:withdrawal",
    ctx.userId,
    RATE_LIMITS.financeMutation
  );
  if (!rate.allowed) {
    return {
      success: false,
      error: "Too many withdrawal requests. Please wait and try again.",
    };
  }

  // Durable request identity. The caller's key is stable across retries of the
  // same intended withdrawal; a customer-request payment carries a stable
  // request id of its own. Only a caller that supplies neither gets a fresh
  // identity, which is the legacy path for scripts and older clients.
  const requestKey = idempotencyKey?.trim() || payment?.requestId || null;
  const referenceId =
    referenceIdOverride && /^WDR-[A-Za-z0-9:_-]{8,120}$/.test(referenceIdOverride)
      ? referenceIdOverride
      : requestKey && /^[A-Za-z0-9:_-]{8,120}$/.test(requestKey)
        ? `WDR-${requestKey}`
        : `WDR-${randomBytes(8).toString("hex")}`;

  // TENANT SCOPED account fetch.
  const account = await db.susuAccount.findFirst({
    where: { id: accountId, tenantId: ctx.tenantId },
    include: {
      cycles: { where: { status: "active" }, take: 1 },
      customer: true,
    },
  });

  if (!account) return { success: false, error: "Susu account not found" };
  if (account.status !== "active")
    return { success: false, error: "Account is not active" };
  if (!account.cycles.length)
    return { success: false, error: "No active cycle found" };

  const cycle = account.cycles[0];
  const dailyContribution = Number(cycle.dailyContribution);

  const responsibleBranchId = await resolveWriteBranch(ctx, branchId);
  if (!responsibleBranchId && !(await isBranchlessTenant(ctx))) {
    return {
      success: false,
      error:
        (await resolveBranchScope(ctx)).kind === "all"
          ? "Select the branch responsible for this payment"
          : "No active branch is available in your scope",
    };
  }

  const amountMinor = Math.round(amount * 100);

  // Unified control decision (Phase 1, C3). Nothing here is hard-coded: the
  // tenant's effective policy decides direct posting, a fresh step-up, an
  // independent approval, or a hard block.
  const control = await resolveControlDecision({
    tenantId: ctx.tenantId,
    operation: "susu.withdrawal",
    amountPesewa: amountMinor,
    branchId: responsibleBranchId,
    actorId: ctx.userId,
    dailySpentPesewa: await withdrawalsTodayPesewa(
      ctx.tenantId,
      responsibleBranchId
    ),
  });
  if (control.blocked) {
    return {
      success: false,
      error: control.blockMessage ?? "This withdrawal is blocked by policy.",
    };
  }

  // A sole-administrator exception is the one route that posts money without a
  // second person. It is only available where an owner-authored policy allows
  // it, and it must carry a written reason the owner will read.
  if (control.singleAdministratorException && (notes?.trim().length ?? 0) < 10) {
    return {
      success: false,
      error:
        "This business has a single administrator. A sole-administrator exception needs a written reason of at least 10 characters.",
    };
  }

  // Bind the decision to the exact operation. A later approval for a different
  // amount, account or branch cannot be replayed against this one.
  const payloadHash = operationFingerprint("susu.withdrawal", {
    tenantId: ctx.tenantId,
    accountId: account.id,
    amountMinor,
    commissionBasisPesewa: Math.round(dailyContribution * 100),
    branchId: responsibleBranchId,
    referenceId,
    requestId: payment?.requestId ?? null,
  });
  const policyVersionIds = serializePolicyVersionIds(control.policyVersionIds);

  const approvalContext: ApprovalContext | null =
    control.requiresApproval || control.singleAdministratorException
      ? {
          tenantId: ctx.tenantId,
          action: "susu.withdrawal",
          targetType: "susuAccount",
          targetId: account.id,
          scopeBranchId: responsibleBranchId,
          amountMinor,
          payloadHash,
          policyVersionIds,
          requestKey: referenceId,
          reason: notes?.trim() || "Susu withdrawal",
          requesterId: ctx.userId,
          singleAdministratorException: control.singleAdministratorException
            ? "allow"
            : "deny",
        }
      : null;

  // Phase 4: an approved customer withdrawal request carries a real independent
  // approval from a different administrator. It is re-read from the database
  // here, and again inside the posting transaction, so the floor is never
  // satisfied by a parameter the caller controls.
  const domainEvidence: DomainApprovalEvidence | null =
    approvalContext && !approvalId && payment?.requestId
      ? {
          requestId: payment.requestId,
          accountId: account.id,
          amountMinor,
          actorId: ctx.userId,
          branchId: responsibleBranchId,
        }
      : null;
  const domainApproval = domainEvidence
    ? await findIndependentDomainApproval(db, ctx.tenantId, domainEvidence)
    : null;

  let exceptionUsed = false;
  if (approvalContext) {
    if (domainApproval) {
      // Consumed inside the transaction, like any other approval.
    } else {
      const dual = await decideDualControl(approvalContext, approvalId);
      if (dual.kind === "denied") return { success: false, error: dual.error };
      if (dual.kind === "pending") {
        return {
          success: false,
          requiresApproval: true,
          approvalId: dual.approvalId,
          error:
            "This withdrawal needs approval from a different administrator before it is posted.",
        };
      }
      exceptionUsed = dual.exceptionUsed;
    }
  } else if (approvalId) {
    return {
      success: false,
      error: "This withdrawal does not require an approval.",
    };
  }

  try {
    const result = await db.$transaction(async (tx) => {
      // SEC-04: consume the grant inside the same transaction as every balance
      // change, bound to this account and this exact amount.
      const stepUp = await claimStepUpGrant(tx, {
        token: stepUpToken,
        subjectType: "user",
        subjectId: ctx.userId,
        sessionId: stepUpSessionBinding(session, ctx.userId),
        purpose: stepUpPurpose ?? "susu.withdrawal",
        targetType: "susuAccount",
        targetId: account.id,
        context: {
          amountMinor: String(Math.round(amount * 100)),
          currency: "GHS",
        },
      });
      if (!stepUp.ok) throw new StepUpDeniedError(stepUp.error);

      // Serialise balance changes for this account on PostgreSQL.
      await lockAccountForUpdate(tx, account.id);

      // Maker-checker: consume the approval in the same transaction as the
      // posting, or record the audited sole-administrator exception. Either way
      // a committed withdrawal always has its control row.
      if (approvalContext) {
        if (exceptionUsed) {
          await recordSingleAdministratorExceptionTx(tx, approvalContext);
        } else if (domainEvidence) {
          const verified = await findIndependentDomainApproval(
            tx,
            ctx.tenantId,
            domainEvidence
          );
          if (!verified || verified.approvalId !== domainApproval?.approvalId) {
            throw new Error("APPROVAL_INVALID");
          }
          await recordIndependentDomainApprovalTx(tx, approvalContext, verified);
        } else {
          const consumed = await consumeFinancialApproval(tx, approvalId!, {
            tenantId: ctx.tenantId,
            action: "susu.withdrawal",
            targetId: account.id,
            actorId: ctx.userId,
            amountMinor,
            payloadHash,
            scopeBranchId: responsibleBranchId,
          });
          if (!consumed) throw new Error("APPROVAL_INVALID");
        }
      }

      // Re-read the cycle inside the transaction and claim the commission in a
      // single conditional update. Concurrent withdrawals cannot both charge it.
      const cycleRow = await tx.susuCycle.findFirst({
        where: { id: cycle.id, tenantId: ctx.tenantId },
      });
      if (!cycleRow || cycleRow.status !== "active") {
        throw new Error("No active cycle found");
      }

      const cycleContributions = await tx.contribution.findMany({
        where: { cycleId: cycle.id, tenantId: ctx.tenantId },
      });
      const cycleWithdrawals = await tx.withdrawal.findMany({
        where: {
          cycleId: cycle.id,
          status: "completed",
          tenantId: ctx.tenantId,
        },
      });
      const cycleCommissions = await tx.commission.findMany({
        where: { cycleId: cycle.id, tenantId: ctx.tenantId },
      });

      const totalContributed = cycleContributions.reduce(
        (sum, c) => sum + Number(c.amount),
        0
      );
      const totalWithdrawn = cycleWithdrawals.reduce(
        (sum, w) => sum + Number(w.netAmount),
        0
      );
      const totalCommissions = cycleCommissions.reduce(
        (sum, c) => sum + Number(c.amount),
        0
      );

      const currentBalance = calculateCycleBalance(
        totalContributed,
        totalWithdrawn,
        totalCommissions
      );

      let commissionAmount = 0;
      let commissionClaimed = false;
      if (!cycleRow.commissionCharged) {
        const claimed = await tx.susuCycle.updateMany({
          where: {
            id: cycleRow.id,
            tenantId: ctx.tenantId,
            commissionCharged: false,
          },
          data: { commissionCharged: true },
        });
        if (claimed.count === 1) {
          commissionAmount = dailyContribution;
          commissionClaimed = true;
          await tx.commission.create({
            data: {
              tenantId: ctx.tenantId,
              accountId: account.id,
              cycleId: cycleRow.id,
              branchId: account.branchId ?? responsibleBranchId ?? null,
              amount: commissionAmount,
              basis: "one_day_contribution",
              triggeredBy: "first_withdrawal",
              recordedById: ctx.userId,
            },
          });
        }
      }

      const availableAfterCommission = currentBalance - commissionAmount;
      if (amount > availableAfterCommission) {
        throw new Error(
          `Insufficient balance. Available: ${formatCedi(
            availableAfterCommission
          )}${
            commissionAmount > 0
              ? ` (after ${formatCedi(commissionAmount)} commission)`
              : ""
          }`
        );
      }

      const remainingBalance = availableAfterCommission - amount;

      const withdrawal = await tx.withdrawal.create({
        data: {
          tenantId: ctx.tenantId,
          branchId: responsibleBranchId,
          requestId: payment?.requestId ?? null,
          paymentMethod: payment?.method ?? null,
          paymentReference: payment?.reference ?? null,
          evidenceRef: payment?.evidenceRef ?? null,
          reasonCode: payment?.reasonCode ?? undefined,
          paidById: payment?.paidById ?? ctx.userId,
          paidAt: payment?.paidAt ?? new Date(),
          acknowledgedById: payment?.acknowledgedById ?? undefined,
          acknowledgedAt: payment?.acknowledgedAt ?? undefined,
          accountId: account.id,
          cycleId: cycleRow.id,
          requestedAmount: amount,
          commissionAmount,
          netAmount: amount,
          remainingBalance,
          status: "completed",
          authorizedById: ctx.userId,
          referenceId,
          payloadFingerprint: payloadHash,
          policyVersionIds,
          approvalId: approvalContext && !exceptionUsed ? approvalId ?? null : null,
          notes,
        },
      });

      await createAuditLogTx(tx, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        // Branch attribution was previously dropped on this path, which made a
        // branch-scoped withdrawal invisible in branch activity reporting.
        branchId: responsibleBranchId,
        action: "susu.withdrawal_processed",
        entityType: "withdrawal",
        entityId: withdrawal.id,
        details: {
          accountId,
          requestedAmount: Number(withdrawal.requestedAmount),
          commissionAmount: Number(withdrawal.commissionAmount),
          netAmount: Number(withdrawal.netAmount),
          remainingBalance: Number(withdrawal.remainingBalance),
          referenceId,
          approvalId: withdrawal.approvalId,
          approvalException: exceptionUsed,
          // Who actually applied the approval. On the maker-checker path this is
          // the approving administrator, not the person who requested it.
          approvedBy: approvalContext && !exceptionUsed ? ctx.userId : null,
          requestedBy: approvalContext ? approvalContext.requesterId : ctx.userId,
          payloadHash,
          policyVersionIds,
          policyRiskCategory: control.riskCategory,
        },
      });

      await enqueueReceiptForTransactionTx(tx, {
        tenantId: ctx.tenantId,
        customerId: account.customerId,
        subjectType: "withdrawal",
        subjectId: withdrawal.id,
        receipt: {
          businessName: ctx.tenantName,
          transactionType: "withdrawal",
          amount: Number(withdrawal.netAmount),
          currency: "GHS",
          reference: referenceId,
          occurredAt: withdrawal.createdAt,
          accountReference: account.accountId,
          confirmationStatus: "confirmed",
        },
      });

      return {
        withdrawal,
        commissionAmount,
        netAmount: amount,
        commissionClaimed,
      };
    });

    queueCustomerReceiptDelivery();
    revalidatePath("/susu/admin/withdrawals");
    revalidatePath("/susu/admin/customers");
    revalidatePath("/susu/admin");
    return { success: true, data: result };
  } catch (error) {
    if (error instanceof StepUpDeniedError) {
      return { success: false, error: error.message };
    }
    if (error instanceof Error && error.message === "APPROVAL_INVALID") {
      return {
        success: false,
        error:
          "This approval can no longer be applied. It may have expired, been used already, or no longer matches this withdrawal.",
      };
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      // Same request identity replayed: return the original posting when the
      // financial substance is identical, and refuse when it is not.
      const existing = await db.withdrawal.findFirst({
        where: { tenantId: ctx.tenantId, referenceId },
        select: {
          id: true,
          referenceId: true,
          accountId: true,
          requestedAmount: true,
          netAmount: true,
          commissionAmount: true,
          remainingBalance: true,
          payloadFingerprint: true,
          createdAt: true,
        },
      });
      if (existing) {
        if (
          existing.payloadFingerprint &&
          payloadHash &&
          existing.payloadFingerprint !== payloadHash
        ) {
          return {
            success: false,
            error:
              "That request identity was already used for a different withdrawal. Reload the page and submit again.",
          };
        }
        // A retry of the same intended withdrawal is not a second success:
        // the administrator must see that the money already moved.
        return {
          success: false,
          error: "This withdrawal was already processed. Reload the page to see it.",
        };
      }
      return {
        success: false,
        error: "This withdrawal was already processed.",
      };
    }
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Withdrawal could not be processed",
    };
  }
}

export async function getWithdrawals(params?: {
  page?: number;
  limit?: number;
  accountId?: string;
  cycleId?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const ctx = await requireTenantAdminSusu();

  const page = params?.page || 1;
  const limit = params?.limit || 20;
  const skip = (page - 1) * limit;

  const scope = await resolveBranchScope(ctx);
  const where: Record<string, unknown> = { tenantId: ctx.tenantId };
  if (scope.kind === "limited") where.branchId = { in: scope.branchIds };
  if (params?.accountId) where.accountId = params.accountId;
  if (params?.cycleId) where.cycleId = params.cycleId;

  if (params?.dateFrom || params?.dateTo) {
    where.createdAt = {};
    const dateRange = where.createdAt as Record<string, Date>;
    if (params.dateFrom)
      dateRange.gte = new Date(params.dateFrom + "T00:00:00.000Z");
    if (params.dateTo)
      dateRange.lte = new Date(params.dateTo + "T23:59:59.999Z");
  }

  const [withdrawals, total] = await Promise.all([
    db.withdrawal.findMany({
      where,
      include: {
        account: {
          include: {
            customer: { select: { customerId: true, fullName: true } },
          },
        },
        cycle: true,
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    db.withdrawal.count({ where }),
  ]);

  return {
    withdrawals,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}
