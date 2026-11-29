import { db } from "@/lib/db";

/**
 * Subscription exemption for the MaaCash internal testing/demonstration
 * account.
 *
 * This is a platform-controlled, tenant-scoped property — never an inferred
 * identity such as an email domain, session flag or plan name. It waives
 * subscription gating and package limits; it does not create a payment,
 * activate a customer plan, or change billing behaviour for any other tenant.
 */
export const SUBSCRIPTION_EXEMPTION_KINDS = [
  "internal_testing",
  "internal_demonstration",
] as const;

export type SubscriptionExemptionKind = (typeof SUBSCRIPTION_EXEMPTION_KINDS)[number];

export interface SubscriptionExemption {
  active: boolean;
  kind: SubscriptionExemptionKind | null;
  reason: string | null;
  grantedAt: string | null;
  grantedBy: string | null;
}

export function isSubscriptionExemptionKind(value: unknown): value is SubscriptionExemptionKind {
  return (
    typeof value === "string" &&
    (SUBSCRIPTION_EXEMPTION_KINDS as readonly string[]).includes(value)
  );
}

export function subscriptionExemptionLabel(kind: SubscriptionExemptionKind | null): string {
  return kind === "internal_demonstration"
    ? "Internal demonstration account"
    : "Internal testing account";
}

export async function loadSubscriptionExemption(tenantId: string): Promise<SubscriptionExemption> {
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: {
      subscriptionExempt: true,
      subscriptionExemptionKind: true,
      subscriptionExemptionReason: true,
      subscriptionExemptionGrantedAt: true,
      subscriptionExemptionGrantedBy: true,
    },
  });
  const active = Boolean(tenant?.subscriptionExempt);
  return {
    active,
    kind: active && isSubscriptionExemptionKind(tenant?.subscriptionExemptionKind)
      ? tenant.subscriptionExemptionKind
      : null,
    reason: active ? tenant?.subscriptionExemptionReason ?? null : null,
    grantedAt: active ? tenant?.subscriptionExemptionGrantedAt?.toISOString() ?? null : null,
    grantedBy: active ? tenant?.subscriptionExemptionGrantedBy ?? null : null,
  };
}

export async function isSubscriptionExempt(tenantId: string): Promise<boolean> {
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: { subscriptionExempt: true },
  });
  return Boolean(tenant?.subscriptionExempt);
}

/**
 * Sign-in redirect decision. An exempt tenant is never sent to Billing for a
 * first payment, even when a stale pending subscription row still exists.
 */
export async function tenantRequiresFirstPayment(tenantId: string): Promise<boolean> {
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: { subscriptionExempt: true },
  });
  if (tenant?.subscriptionExempt) return false;

  const [active, awaitingPayment] = await Promise.all([
    db.zeliSubscription.findFirst({
      where: { tenantId, status: { in: ["active", "grace_period"] } },
      select: { id: true },
    }),
    db.zeliSubscription.findFirst({
      where: { tenantId, status: { in: ["pending_payment", "pending"] } },
      select: { id: true },
    }),
  ]);
  return !active && Boolean(awaitingPayment);
}

/** Payment entry points refuse to charge an exempt account. */
export async function assertNotSubscriptionExempt(
  tenantId: string,
  message = "This account is subscription-exempt. No payment is required."
): Promise<void> {
  if (await isSubscriptionExempt(tenantId)) {
    throw new Error(message);
  }
}
