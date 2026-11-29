import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { createAuditLog, createAuditLogTx } from "@/lib/audit";
import { raiseSecurityAlert, recordSecurityEvent } from "@/lib/security/events";
import type { FinancialOperation } from "@/lib/finance/control-policy";

/**
 * Maker-checker (dual control) for sensitive financial actions.
 *
 * Policy, as approved by the owner:
 *
 * - When the tenant has MORE THAN ONE active administrator, a sensitive
 *   correction or reversal made by one administrator must be approved by a
 *   DIFFERENT active administrator before it is posted.
 * - When the tenant has exactly ONE active administrator, the operation may
 *   proceed through the controlled single-administrator exception: it still
 *   requires a fresh step-up grant and a recorded reason, it is audited as an
 *   exception, and the business owner receives a critical alert (in-app and
 *   email). Whether the exception is available at all is a policy decision
 *   (`FinancialControlPolicy.allowSingleAdministratorException`); callers that
 *   do not consult policy keep the historical behaviour.
 * - Whether an operation needs approval at all, and at what amount, is decided
 *   by the unified engine in `@/lib/finance/control-policy`. No threshold is
 *   hard-coded here and no production amount is invented.
 *
 * Every approval is bound to the exact operation: tenant, action, target, the
 * amount in integer pesewa, the owning branch and a SHA-256 payload
 * fingerprint. The approval row is consumed in the same transaction as the
 * financial write, so a crash can never post a correction twice or post one
 * without an approval.
 */

export const FINANCIAL_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

export type DualControlAction = FinancialOperation;

/** True when another active administrator exists in the tenant. */
export async function hasSecondAdministrator(
  tenantId: string,
  requesterId: string
): Promise<boolean> {
  const count = await db.user.count({
    where: {
      tenantId,
      role: "admin",
      status: "active",
      id: { not: requesterId },
    },
  });
  return count > 0;
}

export interface ApprovalContext {
  tenantId: string;
  action: DualControlAction;
  targetType: string;
  targetId: string;
  amountMinor?: number | null;
  reason: string;
  requesterId: string;
  /** Branch that owns the money movement. Bound into the approval. */
  scopeBranchId?: string | null;
  /** SHA-256 of the exact operation payload (see operation-fingerprint.ts). */
  payloadHash?: string | null;
  /** Canonical JSON of the approved values, when they cannot be rebuilt later. */
  payloadSnapshot?: string | null;
  /** Policy versions that produced the decision, as a JSON array string. */
  policyVersionIds?: string | null;
  /** Stable retry identity, so a repeated request reuses one approval. */
  requestKey?: string | null;
  /**
   * When a second administrator is required but none exists: `"allow"` posts
   * through the audited exception, `"deny"` blocks. Defaults to `"allow"` so
   * callers that have not yet adopted policy keep their prior behaviour.
   */
  singleAdministratorException?: "allow" | "deny";
}

export type DualControlDecision =
  | { kind: "proceed"; exceptionUsed: boolean }
  | { kind: "pending"; approvalId: string };

/**
 * Create (or reuse) a pending approval request. Returns the request id.
 * The caller returns "awaiting approval" to the administrator.
 *
 * Reuse is keyed on the tenant, action, target and caller-supplied request key,
 * so pressing the same button twice yields one approval instead of two.
 */
export async function requestFinancialApproval(
  ctx: ApprovalContext
): Promise<string> {
  const request = await db.$transaction(async (tx) => {
    if (ctx.requestKey) {
      const existing = await tx.financialApproval.findFirst({
        where: {
          tenantId: ctx.tenantId,
          action: ctx.action,
          targetId: ctx.targetId,
          requestKey: ctx.requestKey,
          status: "pending",
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (existing) return existing;
    }

    const created = await tx.financialApproval.create({
      data: {
        tenantId: ctx.tenantId,
        action: ctx.action,
        targetType: ctx.targetType,
        targetId: ctx.targetId,
        scopeBranchId: ctx.scopeBranchId ?? null,
        amountMinor: ctx.amountMinor ?? null,
        payloadHash: ctx.payloadHash ?? null,
        payloadSnapshot: ctx.payloadSnapshot ?? null,
        policyVersionIds: ctx.policyVersionIds ?? null,
        requestKey: ctx.requestKey ?? null,
        reason: ctx.reason,
        requestedBy: ctx.requesterId,
        expiresAt: new Date(Date.now() + FINANCIAL_APPROVAL_TTL_MS),
      },
      select: { id: true },
    });

    await createAuditLogTx(tx, {
      userId: ctx.requesterId,
      tenantId: ctx.tenantId,
      branchId: ctx.scopeBranchId ?? null,
      action: "finance.approval_requested",
      entityType: ctx.targetType,
      entityId: ctx.targetId,
      details: {
        approvalId: created.id,
        operation: ctx.action,
        amountMinor: ctx.amountMinor ?? null,
        payloadHash: ctx.payloadHash ?? null,
        policyVersionIds: ctx.policyVersionIds ?? null,
        requestKey: ctx.requestKey ?? null,
        reason: ctx.reason,
      },
    });

    return created;
  });

  recordSecurityEvent({
    event: "finance.approval_requested",
    outcome: "success",
    actorType: "user",
    actorId: ctx.requesterId,
    tenantId: ctx.tenantId,
    route: ctx.action,
    reason: "maker_checker_required",
  });

  const tenant = await db.businessTenant.findUnique({
    where: { id: ctx.tenantId },
    select: { name: true },
  });
  await raiseSecurityAlert({
    event: "finance.approval_requested",
    severity: "critical",
    title: "A financial correction needs a second administrator",
    body:
      `A ${ctx.action.replace(/[._]/g, " ")} on ${tenant?.name ?? "this business"} was requested and is awaiting approval by a different administrator. ` +
      `Recorded reason: ${ctx.reason}`,
    audience: "tenant_admin",
    tenantId: ctx.tenantId,
    dedupeKey: `finance-approval-request:${request.id}`,
  });

  return request.id;
}

/**
 * Record the approved single-administrator exception. The exception row is
 * already consumed: there is no second person to approve it.
 */
export async function recordSingleAdministratorException(
  ctx: ApprovalContext
): Promise<void> {
  const now = new Date();
  await db.financialApproval.create({
    data: {
      tenantId: ctx.tenantId,
      action: ctx.action,
      targetType: ctx.targetType,
      targetId: ctx.targetId,
      scopeBranchId: ctx.scopeBranchId ?? null,
      amountMinor: ctx.amountMinor ?? null,
      payloadHash: ctx.payloadHash ?? null,
      payloadSnapshot: ctx.payloadSnapshot ?? null,
      policyVersionIds: ctx.policyVersionIds ?? null,
      requestKey: ctx.requestKey ?? null,
      reason: ctx.reason,
      requestedBy: ctx.requesterId,
      status: "consumed",
      approvedBy: null,
      exceptionUsed: true,
      exceptionReason: ctx.reason,
      decidedAt: now,
      consumedAt: now,
      expiresAt: now,
    },
  });

  await createAuditLog({
    userId: ctx.requesterId,
    tenantId: ctx.tenantId,
    branchId: ctx.scopeBranchId ?? null,
    action: "finance.dual_control_exception",
    entityType: ctx.targetType,
    entityId: ctx.targetId,
    details: {
      operation: ctx.action,
      amountMinor: ctx.amountMinor ?? null,
      payloadHash: ctx.payloadHash ?? null,
      policyVersionIds: ctx.policyVersionIds ?? null,
      reason: ctx.reason,
      policy: "single_administrator_exception",
    },
  });

  recordSecurityEvent({
    event: "finance.dual_control_exception",
    outcome: "success",
    actorType: "user",
    actorId: ctx.requesterId,
    tenantId: ctx.tenantId,
    route: ctx.action,
    reason: "single_administrator",
  });

  const tenant = await db.businessTenant.findUnique({
    where: { id: ctx.tenantId },
    select: { name: true },
  });
  await raiseSecurityAlert({
    event: "finance.dual_control_exception",
    severity: "critical",
    title: "Single-administrator financial exception recorded",
    body:
      `A ${ctx.action.replace(/[._]/g, " ")} was posted by the only active administrator of ${tenant?.name ?? "a business"}. ` +
      `Recorded reason: ${ctx.reason}`,
    audience: "tenant_admin",
    tenantId: ctx.tenantId,
    dedupeKey: `finance-exception:${ctx.targetId}:${Date.now()}`,
  });
}

/**
 * Transactional twin of `recordSingleAdministratorException`.
 *
 * The exception row must commit with the money it authorised. A failure here
 * rolls the posting back, so an exception can never be missing from the ledger
 * of an operation that posted.
 */
export async function recordSingleAdministratorExceptionTx(
  tx: Prisma.TransactionClient,
  ctx: ApprovalContext
): Promise<void> {
  const now = new Date();
  await tx.financialApproval.create({
    data: {
      tenantId: ctx.tenantId,
      action: ctx.action,
      targetType: ctx.targetType,
      targetId: ctx.targetId,
      scopeBranchId: ctx.scopeBranchId ?? null,
      amountMinor: ctx.amountMinor ?? null,
      payloadHash: ctx.payloadHash ?? null,
      payloadSnapshot: ctx.payloadSnapshot ?? null,
      policyVersionIds: ctx.policyVersionIds ?? null,
      requestKey: ctx.requestKey ?? null,
      reason: ctx.reason,
      requestedBy: ctx.requesterId,
      status: "consumed",
      approvedBy: null,
      exceptionUsed: true,
      exceptionReason: ctx.reason,
      decidedAt: now,
      consumedAt: now,
      expiresAt: now,
    },
  });

  await createAuditLogTx(tx, {
    userId: ctx.requesterId,
    tenantId: ctx.tenantId,
    branchId: ctx.scopeBranchId ?? null,
    action: "finance.dual_control_exception",
    entityType: ctx.targetType,
    entityId: ctx.targetId,
    details: {
      operation: ctx.action,
      amountMinor: ctx.amountMinor ?? null,
      payloadHash: ctx.payloadHash ?? null,
      policyVersionIds: ctx.policyVersionIds ?? null,
      reason: ctx.reason,
      policy: "single_administrator_exception",
    },
  });
}

/**
 * Resolve what the requester may do now.
 *
 * `approvalId` is supplied when a second administrator is applying an
 * approval; the caller then verifies the row and consumes it inside its
 * transaction. The check is repeated inside `consumeFinancialApproval`.
 */
export async function decideDualControl(
  ctx: ApprovalContext,
  approvalId?: string | null
): Promise<DualControlDecision | { kind: "denied"; error: string }> {
  if (approvalId) {
    const approval = await db.financialApproval.findUnique({
      where: { id: approvalId },
    });
    if (
      !approval ||
      approval.tenantId !== ctx.tenantId ||
      approval.action !== ctx.action ||
      approval.targetType !== ctx.targetType ||
      approval.targetId !== ctx.targetId
    ) {
      return { kind: "denied", error: "This approval does not match the operation." };
    }
    if (approval.status !== "approved") {
      return { kind: "denied", error: "This approval is not ready to be applied." };
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      return { kind: "denied", error: "This approval has expired. Request a new one." };
    }
    // The current caller is the approver applying the correction, so the maker
    // (requestedBy) must be someone else. This is the same-person guard.
    if (approval.requestedBy === ctx.requesterId) {
      return {
        kind: "denied",
        error: "A different administrator must approve this operation.",
      };
    }
    if (!approval.approvedBy) {
      return { kind: "denied", error: "This approval has not been confirmed." };
    }
    if (approval.approvedBy !== ctx.requesterId) {
      return {
        kind: "denied",
        error: "This approval was confirmed by a different administrator.",
      };
    }
    const binding = checkApprovalBinding(approval, ctx);
    if (binding) return { kind: "denied", error: binding };
    return { kind: "proceed", exceptionUsed: false };
  }

  const second = await hasSecondAdministrator(ctx.tenantId, ctx.requesterId);
  if (!second) {
    if (ctx.singleAdministratorException === "deny") {
      return {
        kind: "denied",
        error:
          "This operation needs a second administrator. No other active administrator is available, and the policy does not allow the single-administrator exception.",
      };
    }
    return { kind: "proceed", exceptionUsed: true };
  }

  const approvalId2 = await requestFinancialApproval(ctx);
  return { kind: "pending", approvalId: approvalId2 };
}

interface ApprovalBindingRow {
  amountMinor: number | null;
  payloadHash: string | null;
  scopeBranchId: string | null;
}

function checkApprovalBinding(
  approval: ApprovalBindingRow,
  ctx: ApprovalContext
): string | null {
  if (ctx.payloadHash && approval.payloadHash && approval.payloadHash !== ctx.payloadHash) {
    return "The operation changed after it was approved. Request a new approval.";
  }
  if (ctx.payloadHash && !approval.payloadHash) {
    return "This approval is not bound to an operation payload. Request a new approval.";
  }
  if (
    ctx.amountMinor !== null &&
    ctx.amountMinor !== undefined &&
    approval.amountMinor !== null &&
    approval.amountMinor !== ctx.amountMinor
  ) {
    return "The amount changed after it was approved. Request a new approval.";
  }
  if (
    ctx.scopeBranchId !== undefined &&
    ctx.scopeBranchId !== null &&
    approval.scopeBranchId !== null &&
    approval.scopeBranchId !== ctx.scopeBranchId
  ) {
    return "This approval belongs to a different branch.";
  }
  return null;
}

/**
 * Atomically consume an approved request inside the financial transaction.
 * Returns false when the approval was already used, is no longer valid, or no
 * longer matches the amount / payload / branch being posted, so the caller must
 * abort the whole transaction.
 */
export async function consumeFinancialApproval(
  tx: Prisma.TransactionClient,
  approvalId: string,
  ctx: {
    tenantId: string;
    action: string;
    targetId: string;
    /** The administrator posting the operation right now: the approver. */
    actorId: string;
    amountMinor?: number | null;
    payloadHash?: string | null;
    scopeBranchId?: string | null;
  }
): Promise<boolean> {
  const now = new Date();
  const where: Prisma.FinancialApprovalWhereInput = {
    id: approvalId,
    tenantId: ctx.tenantId,
    action: ctx.action,
    targetId: ctx.targetId,
    status: "approved",
    approvedBy: ctx.actorId,
    requestedBy: { not: ctx.actorId },
    expiresAt: { gt: now },
  };
  if (ctx.amountMinor !== null && ctx.amountMinor !== undefined) {
    where.amountMinor = ctx.amountMinor;
  }
  if (ctx.payloadHash) where.payloadHash = ctx.payloadHash;
  if (ctx.scopeBranchId) where.scopeBranchId = ctx.scopeBranchId;

  const result = await tx.financialApproval.updateMany({
    where,
    data: { status: "consumed", decidedAt: now, consumedAt: now },
  });
  return result.count === 1;
}

/**
 * Mark pending approvals whose 24-hour window has passed as `expired`.
 *
 * Expiry is a real state transition, not a display filter: an operator who
 * queries the ledger sees why an old request cannot be applied. It is performed
 * with a single conditional UPDATE, so two workers sweeping concurrently cannot
 * double-count. The sweep is attributed to the system, never to a user.
 */
export async function expireStaleFinancialApprovals(tenantId?: string): Promise<number> {
  const now = new Date();
  const result = await db.financialApproval.updateMany({
    where: {
      ...(tenantId ? { tenantId } : {}),
      status: "pending",
      expiresAt: { lte: now },
    },
    data: { status: "expired", decidedAt: now },
  });
  if (result.count > 0) {
    recordSecurityEvent({
      event: "finance.approval_expired",
      outcome: "success",
      actorType: "system",
      actorId: "system:financial_approval_expiry",
      tenantId: tenantId ?? null,
      route: "financial_approval.expiry",
      reason: `expired:${result.count}`,
    });
  }
  return result.count;
}

export interface ApprovalRow {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  amountMinor: number | null;
  reason: string;
  requestedBy: string;
  requestedByEmail: string;
  scopeBranchId: string | null;
  payloadHash: string | null;
  exceptionUsed: boolean;
  createdAt: string;
  expiresAt: string;
}

export async function listFinancialApprovals(
  tenantId: string
): Promise<ApprovalRow[]> {
  // Retire anything whose window has closed before the list is built, so the
  // administrator never sees an approvable row that can no longer be applied.
  await expireStaleFinancialApprovals(tenantId);
  const rows = await db.financialApproval.findMany({
    where: {
      tenantId,
      status: "pending",
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const requesters = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((row) => row.requestedBy))] } },
    select: { id: true, email: true },
  });
  const emailById = new Map(requesters.map((row) => [row.id, row.email]));
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    amountMinor: row.amountMinor,
    reason: row.reason,
    requestedBy: row.requestedBy,
    requestedByEmail: emailById.get(row.requestedBy) ?? "unknown",
    scopeBranchId: row.scopeBranchId,
    payloadHash: row.payloadHash,
    exceptionUsed: row.exceptionUsed,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}