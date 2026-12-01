import { db } from "@/lib/db";
import {
  activeEntitlementOverride,
  applyOverrideLimit,
  type EntitlementOverrideView,
} from "@/lib/billing/entitlement-overrides";

/**
 * Package limits are enforced on the server for every create path. A tenant
 * with no subscription at all is not measured against a plan: the only such
 * tenants that can reach these paths are owner-designated demonstration
 * tenants, because the global subscription gate blocks an ordinary business
 * without a package before it reaches them. MaaCash must never lock a business
 * out of records it already owns because a catalogue was introduced later.
 * Only a tenant with a live (active or grace) subscription is measured against
 * its plan.
 */
export type PackageLimitKind = "locations" | "staff";

export interface PackageLimitResult {
  allowed: boolean;
  limit: number | null;
  current: number;
  used: number;
  reason?: "limit_reached" | "subscription_suspended" | "payment_required";
  message?: string;
  /** The tenant-specific exception applied to this check, when any. */
  override?: EntitlementOverrideView | null;
}

export async function packageLimitFor(
  tenantId: string,
  kind: PackageLimitKind
): Promise<{
  limit: number | null;
  current: number;
  suspended: boolean;
  pendingPayment?: boolean;
  override?: EntitlementOverrideView | null;
}> {
  const subscription = await db.zeliSubscription.findFirst({
    where: { tenantId, status: { in: ["active", "grace_period", "suspended"] } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      plan: { select: { locationLimit: true, staffLimit: true } },
    },
  });

  // A pending checkout only blocks a business that has no usable package. Once
  // a live period exists (a manual activation, or a later verified payment) a
  // leftover pending attempt must not keep the business in "payment required":
  // that is the same precedence resolveSubscriptionAccess already applies.
  const awaitingPayment = subscription
    ? null
    : await db.zeliSubscription.findFirst({
        where: { tenantId, status: { in: ["pending_payment", "pending"] } },
        select: { id: true },
      });
  if (awaitingPayment) {
    const current =
      kind === "locations"
        ? await db.location.count({ where: { tenantId, status: "active" } })
        : await db.user.count({ where: { tenantId, role: "worker", status: "active" } });
    return { limit: null, current, suspended: false, pendingPayment: true };
  }

  const [current, suspended] = await Promise.all([
    kind === "locations"
      ? db.location.count({ where: { tenantId, status: "active" } })
      : db.user.count({ where: { tenantId, role: "worker", status: "active" } }),
    Promise.resolve(subscription?.status === "suspended"),
  ]);

  if (!subscription?.plan) {
    return { limit: null, current, suspended };
  }

  // A tenant-specific exception raises the allowance for this subscription
  // term only. It never edits the package, and it ends with the term.
  const planLimit =
    kind === "locations" ? subscription.plan.locationLimit : subscription.plan.staffLimit;
  const override =
    subscription.status === "active"
      ? await activeEntitlementOverride(tenantId, subscription.id, kind)
      : null;

  return {
    limit: applyOverrideLimit(planLimit, override),
    current,
    suspended,
    override,
  };
}

export async function checkPackageLimit(
  tenantId: string,
  kind: PackageLimitKind
): Promise<PackageLimitResult> {
  const { limit, current, suspended, pendingPayment, override } = await packageLimitFor(
    tenantId,
    kind
  );
  const noun = kind === "locations" ? "location" : "staff account";

  if (pendingPayment) {
    return {
      allowed: false,
      limit,
      current,
      used: current,
      reason: "payment_required",
      message: "Complete your first payment in Subscription & Billing to start operations.",
    };
  }
  if (suspended) {
    return {
      allowed: false,
      limit,
      current,
      used: current,
      reason: "subscription_suspended",
      message: `This business is suspended. Renew the package to add a ${noun}.`,
    };
  }
  if (limit === null) {
    return { allowed: true, limit, current, used: current, override };
  }
  if (current >= limit) {
    return {
      allowed: false,
      limit,
      current,
      used: current,
      reason: "limit_reached",
      message: `Your package allows ${limit} active ${noun}${limit === 1 ? "" : "s"}. Upgrade the package to add another.`,
      override,
    };
  }
  return { allowed: true, limit, current, used: current, override };
}
