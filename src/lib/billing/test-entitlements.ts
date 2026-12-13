/**
 * Account-scoped test entitlement.
 *
 * A subscription is a business state. A test account is a person. Confusing the
 * two is what leaves an owner unable to exercise their own product: the account
 * is a legitimate administrator of a real business, but the business has no
 * paid package, so every operational screen redirects to Billing & Plan.
 *
 * The fix is deliberately narrow. One named account may hold one active
 * `subscription_exempt` grant. While it is active:
 *
 *   - the package gate (`enforcePaidOperations`) lets that account through;
 *   - package limits (locations, staff) are not applied to that account.
 *
 * It does nothing else. It grants no role, no module, no branch, no cross-tenant
 * read, and it never touches a subscription, payment or invoice record. Every
 * other account in the same tenant stays on the ordinary package rules, so a
 * business cannot use one test account to run an unpaid operation.
 *
 * Resolution is always server-side: the account id comes from the verified
 * session, and the row is matched by (userId, tenantId). Nothing a browser
 * sends — an email, a header, a form field — can select this exception.
 */

import { db } from "@/lib/db";
import { createAuditLog } from "@/lib/audit";

export const ACCOUNT_ENTITLEMENT_SCOPE = "subscription_exempt";
/**
 * Permanent owner-acceptance scope.
 *
 * Distinct from the time-bound test scope: it has no automatic expiry, is
 * revocable only by a platform superadmin and is tied to one verified account
 * and its exact tenant.
 */
export const OWNER_ACCEPTANCE_SCOPE = "owner_acceptance";

export interface AccountEntitlementView {
  id: string;
  userId: string;
  tenantId: string;
  scope: string;
  reason: string;
  grantedByEmail: string;
  effectiveFrom: Date;
  /** Null only for a permanent owner_acceptance grant. */
  effectiveTo: Date | null;
}

/**
 * The active grant for one account, or null.
 *
 * The tenant id is part of the lookup, not a filter applied afterwards, so a
 * grant can never be read across a tenant boundary. A user that is inactive, or
 * that no longer belongs to the tenant, resolves to null even if a row is still
 * marked active.
 */
export async function activeAccountEntitlement(
  userId: string,
  tenantId: string,
  now: Date = new Date()
): Promise<AccountEntitlementView | null> {
  if (!userId || !tenantId) return null;

  const row = await db.accountEntitlement.findFirst({
    where: {
      userId,
      tenantId,
      scope: { in: [OWNER_ACCEPTANCE_SCOPE, ACCOUNT_ENTITLEMENT_SCOPE] },
      status: "active",
      effectiveFrom: { lte: now },
      // A permanent owner-acceptance row has no end date. Every ordinary row
      // must still be inside its term; the database check rejects the rest.
      OR: [
        { scope: OWNER_ACCEPTANCE_SCOPE, effectiveTo: null },
        { effectiveTo: { gt: now } },
      ],
      user: { tenantId, status: "active" },
    },
    // owner_acceptance sorts before subscription_exempt, so a permanent grant
    // is reported in preference to a temporary one.
    orderBy: [{ scope: "asc" }, { effectiveTo: "desc" }],
    select: {
      id: true,
      userId: true,
      tenantId: true,
      scope: true,
      reason: true,
      grantedByEmail: true,
      effectiveFrom: true,
      effectiveTo: true,
    },
  });
  return row ?? null;
}

/** Cheap boolean form, for call sites that only need the decision. */
export async function hasActiveAccountEntitlement(
  userId: string | null | undefined,
  tenantId: string,
  now: Date = new Date()
): Promise<boolean> {
  if (!userId) return false;
  return (await activeAccountEntitlement(userId, tenantId, now)) !== null;
}

export interface GrantInput {
  userId: string;
  reason: string;
  /** Operator identity performing the grant. Never a client-supplied value. */
  grantedByEmail: string;
  /** Whole days the grant stays valid. Bounded so it cannot become permanent. */
  days: number;
  now?: Date;
}

export interface GrantResult {
  ok: boolean;
  error?: string;
  entitlement?: AccountEntitlementView;
}

const MAX_GRANT_DAYS = 365;

/**
 * Grant the exception to one existing account.
 *
 * Refuses to invent an account, refuses an unknown or ambiguous user, refuses a
 * user that is not an administrator of their tenant, and refuses to stack a
 * second active grant on the same account. The existing grant is returned
 * unchanged in that last case so a repeated operator command is idempotent
 * rather than an error.
 */
export async function grantAccountEntitlement(input: GrantInput): Promise<GrantResult> {
  const now = input.now ?? new Date();
  const reason = input.reason?.trim() ?? "";
  const grantedByEmail = input.grantedByEmail?.trim().toLowerCase() ?? "";

  if (reason.length < 10) {
    return { ok: false, error: "A reason of at least 10 characters is required." };
  }
  if (!grantedByEmail.includes("@")) {
    return { ok: false, error: "The authorising operator email is required." };
  }
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > MAX_GRANT_DAYS) {
    return { ok: false, error: `The grant must last between 1 and ${MAX_GRANT_DAYS} days.` };
  }

  const user = await db.user.findFirst({
    where: { id: input.userId },
    select: { id: true, tenantId: true, role: true, status: true, email: true },
  });
  if (!user || !user.tenantId) {
    return { ok: false, error: "That account does not belong to a business workspace." };
  }
  if (user.status !== "active") {
    return { ok: false, error: "That account is not active." };
  }
  if (user.role !== "admin") {
    return { ok: false, error: "Only an administrator account can hold a test entitlement." };
  }

  const existing = await activeAccountEntitlement(user.id, user.tenantId, now);
  if (existing) return { ok: true, entitlement: existing };

  const effectiveTo = new Date(now.getTime() + input.days * 24 * 60 * 60 * 1000);
  const created = await db.accountEntitlement.create({
    data: {
      tenantId: user.tenantId,
      userId: user.id,
      scope: ACCOUNT_ENTITLEMENT_SCOPE,
      status: "active",
      reason,
      grantedByEmail,
      effectiveFrom: now,
      effectiveTo,
    },
    select: {
      id: true,
      userId: true,
      tenantId: true,
      scope: true,
      reason: true,
      grantedByEmail: true,
      effectiveFrom: true,
      effectiveTo: true,
    },
  });

  await createAuditLog({
    userId: user.id,
    tenantId: user.tenantId,
    action: "account.entitlement_granted",
    entityType: "accountEntitlement",
    entityId: created.id,
    details: {
      scope: ACCOUNT_ENTITLEMENT_SCOPE,
      reason,
      grantedByEmail,
      effectiveTo: effectiveTo.toISOString(),
      policy:
        "Package gate and package limits are skipped for this account only. No subscription or payment record was created or changed.",
    },
  });

  return { ok: true, entitlement: created };
}

export async function revokeAccountEntitlement(input: {
  entitlementId: string;
  revokedByEmail: string;
  reason: string;
  now?: Date;
}): Promise<{ ok: boolean; error?: string }> {
  const now = input.now ?? new Date();
  const row = await db.accountEntitlement.findUnique({
    where: { id: input.entitlementId },
    select: { id: true, userId: true, tenantId: true, status: true },
  });
  if (!row) return { ok: false, error: "That entitlement does not exist." };
  if (row.status !== "active") return { ok: true };

  await db.accountEntitlement.update({
    where: { id: row.id },
    data: {
      status: "revoked",
      revokedAt: now,
      revokedByEmail: input.revokedByEmail,
      revokeReason: input.reason?.trim() || "Revoked by operator.",
    },
  });

  await createAuditLog({
    userId: row.userId,
    tenantId: row.tenantId,
    action: "account.entitlement_revoked",
    entityType: "accountEntitlement",
    entityId: row.id,
    details: {
      revokedByEmail: input.revokedByEmail,
      reason: input.reason?.trim() || "Revoked by operator.",
    },
  });

  return { ok: true };
}
