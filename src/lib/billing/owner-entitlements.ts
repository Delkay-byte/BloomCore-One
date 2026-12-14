/**
 * Permanent, account-specific owner acceptance access.
 *
 * This is not a subscription and not a tenant-wide exemption. One verified
 * administrator account, in its exact tenant, may hold one active
 * `owner_acceptance` grant. The grant has no automatic expiry, is revocable by
 * a platform superadmin and leaves a permanent platform audit trail.
 *
 * Every function here is server-side. The operator identity is passed in by the
 * caller only after the platform session has been verified; no email, user id
 * or scope from a browser can select or grant the exception.
 */

import { db } from "@/lib/db";
import { createPlatformAuditLogInTransaction } from "@/lib/platform-audit";
import { OWNER_ACCEPTANCE_SCOPE } from "@/lib/billing/test-entitlements";

export interface OwnerAcceptanceOperator {
  adminId: string;
  email: string;
}

export interface OwnerAcceptanceView {
  id: string;
  tenantId: string;
  userId: string;
  scope: string;
  status: string;
  reason: string;
  grantedByEmail: string;
  grantedByPlatformAdminId: string | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  revokedAt: Date | null;
  revokedByEmail: string | null;
  revokeReason: string | null;
}

export type OwnerAcceptanceResult =
  | { ok: true; entitlement: OwnerAcceptanceView; created: boolean }
  | { ok: false; error: string };

function view(row: OwnerAcceptanceView): OwnerAcceptanceView {
  return row;
}

function activeKeyFor(userId: string, tenantId: string): string {
  return `${userId}:${tenantId}:${OWNER_ACCEPTANCE_SCOPE}`;
}

/**
 * Grant permanent acceptance access to one exact account.
 *
 * Refuses a mismatched tenant, a non-administrator, an inactive account, a
 * closed or suspended workspace, and a second active permanent grant. A repeat
 * call for the same account is idempotent and returns the existing row.
 */
export async function grantOwnerAcceptance(input: {
  tenantId: string;
  beneficiaryUserId: string;
  operator: OwnerAcceptanceOperator;
  reason: string;
  now?: Date;
}): Promise<OwnerAcceptanceResult> {
  const now = input.now ?? new Date();
  const tenantId = input.tenantId?.trim();
  const userId = input.beneficiaryUserId?.trim();
  const reason = input.reason?.trim() ?? "";
  const operatorEmail = input.operator?.email?.trim().toLowerCase() ?? "";
  const operatorId = input.operator?.adminId?.trim() ?? "";

  if (!tenantId || !userId) {
    return { ok: false, error: "A verified account and workspace are required." };
  }
  if (!operatorId || !operatorEmail.includes("@")) {
    return { ok: false, error: "A verified platform superadmin is required." };
  }
  if (reason.length < 10) {
    return { ok: false, error: "A reason of at least 10 characters is required." };
  }

  const activeKey = activeKeyFor(userId, tenantId);
  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, tenantId: true, role: true, status: true },
      });
      if (!user || user.tenantId !== tenantId) {
        return { ok: false as const, error: "That account does not belong to this workspace." };
      }
      if (user.status !== "active") {
        return { ok: false as const, error: "That account is not active." };
      }
      if (user.role !== "admin") {
        return { ok: false as const, error: "Only an administrator account can hold owner acceptance access." };
      }

      const tenant = await tx.businessTenant.findUnique({
        where: { id: tenantId },
        select: { id: true, code: true, status: true },
      });
      if (!tenant) return { ok: false as const, error: "That workspace does not exist." };
      // A permanent test grant must never reopen a workspace the platform has
      // closed. Only an operating workspace can carry it.
      if (tenant.status !== "ACTIVE" && tenant.status !== "PENDING_PAYMENT") {
        return {
          ok: false as const,
          error: "A closed, suspended or provisioning workspace cannot receive owner acceptance access.",
        };
      }

      const existing = await tx.accountEntitlement.findFirst({
        where: {
          userId,
          tenantId,
          scope: OWNER_ACCEPTANCE_SCOPE,
          status: "active",
        },
        select: {
          id: true, tenantId: true, userId: true, scope: true, status: true, reason: true,
          grantedByEmail: true, grantedByPlatformAdminId: true,
          effectiveFrom: true, effectiveTo: true, revokedAt: true,
          revokedByEmail: true, revokeReason: true,
        },
      });
      if (existing) return { ok: true as const, entitlement: view(existing), created: false };

      const created = await tx.accountEntitlement.create({
        data: {
          tenantId,
          userId,
          scope: OWNER_ACCEPTANCE_SCOPE,
          status: "active",
          reason,
          grantedByEmail: operatorEmail,
          grantedByPlatformAdminId: operatorId,
          effectiveFrom: now,
          effectiveTo: null,
          activeKey,
        },
        select: {
          id: true, tenantId: true, userId: true, scope: true, status: true, reason: true,
          grantedByEmail: true, grantedByPlatformAdminId: true,
          effectiveFrom: true, effectiveTo: true, revokedAt: true,
          revokedByEmail: true, revokeReason: true,
        },
      });

      await createPlatformAuditLogInTransaction(tx, {
        actorId: operatorId,
        actorEmail: operatorEmail,
        action: "account.owner_acceptance_granted",
        tenantId,
        tenantCode: tenant.code,
        entityType: "AccountEntitlement",
        entityId: created.id,
        reason,
        details: {
          scope: OWNER_ACCEPTANCE_SCOPE,
          beneficiaryUserId: userId,
          permanent: true,
          revocable: true,
          financialMutation: false,
          subscriptionCreated: false,
        },
      });

      return { ok: true as const, entitlement: view(created), created: true };
    });
  } catch (error) {
    // The unique active key is the concurrency guard: two simultaneous grants
    // cannot both create an active row.
    if ((error as { code?: string })?.code === "P2002") {
      const existing = await db.accountEntitlement.findFirst({
        where: { userId, tenantId, scope: OWNER_ACCEPTANCE_SCOPE, status: "active" },
        select: {
          id: true, tenantId: true, userId: true, scope: true, status: true, reason: true,
          grantedByEmail: true, grantedByPlatformAdminId: true,
          effectiveFrom: true, effectiveTo: true, revokedAt: true,
          revokedByEmail: true, revokeReason: true,
        },
      });
      if (existing) return { ok: true, entitlement: view(existing), created: false };
    }
    throw error;
  }
}

/**
 * Revoke one permanent grant. The grant fields are preserved; only the
 * revocation fields are written, so history is never rewritten.
 */
export async function revokeOwnerAcceptance(input: {
  entitlementId: string;
  operator: OwnerAcceptanceOperator;
  reason: string;
  now?: Date;
}): Promise<{ ok: boolean; error?: string }> {
  const now = input.now ?? new Date();
  const operatorEmail = input.operator?.email?.trim().toLowerCase() ?? "";
  const operatorId = input.operator?.adminId?.trim() ?? "";
  const reason = input.reason?.trim() ?? "";
  if (!operatorId || !operatorEmail.includes("@")) {
    return { ok: false, error: "A verified platform superadmin is required." };
  }
  if (reason.length < 10) {
    return { ok: false, error: "A reason of at least 10 characters is required." };
  }

  return db.$transaction(async (tx) => {
    const row = await tx.accountEntitlement.findUnique({
      where: { id: input.entitlementId },
      select: {
        id: true, tenantId: true, userId: true, scope: true, status: true,
        grantedByEmail: true, grantedByPlatformAdminId: true, effectiveFrom: true,
        effectiveTo: true, revokedAt: true,
      },
    });
    if (!row || row.scope !== OWNER_ACCEPTANCE_SCOPE) {
      return { ok: false, error: "That owner acceptance grant does not exist." };
    }
    if (row.status !== "active") return { ok: true };

    const tenant = await tx.businessTenant.findUnique({
      where: { id: row.tenantId },
      select: { code: true },
    });
    await tx.accountEntitlement.update({
      where: { id: row.id },
      data: {
        status: "revoked",
        activeKey: null,
        revokedAt: now,
        revokedByEmail: operatorEmail,
        revokedByPlatformAdminId: operatorId,
        revokeReason: reason,
      },
    });
    await createPlatformAuditLogInTransaction(tx, {
      actorId: operatorId,
      actorEmail: operatorEmail,
      action: "account.owner_acceptance_revoked",
      tenantId: row.tenantId,
      tenantCode: tenant?.code ?? null,
      entityType: "AccountEntitlement",
      entityId: row.id,
      reason,
      details: {
        scope: OWNER_ACCEPTANCE_SCOPE,
        beneficiaryUserId: row.userId,
        grantedAt: row.effectiveFrom.toISOString(),
        grantedByEmail: row.grantedByEmail,
        grantedByPlatformAdminId: row.grantedByPlatformAdminId,
        permanent: true,
        financialMutation: false,
      },
    });
    return { ok: true };
  });
}

/** Tenant-scoped history for the platform console. Newest first. */
export async function listOwnerAcceptance(tenantId: string): Promise<OwnerAcceptanceView[]> {
  return db.accountEntitlement.findMany({
    where: { tenantId, scope: OWNER_ACCEPTANCE_SCOPE },
    orderBy: { effectiveFrom: "desc" },
    select: {
      id: true, tenantId: true, userId: true, scope: true, status: true, reason: true,
      grantedByEmail: true, grantedByPlatformAdminId: true,
      effectiveFrom: true, effectiveTo: true, revokedAt: true,
      revokedByEmail: true, revokeReason: true,
    },
  });
}
