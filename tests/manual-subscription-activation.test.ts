import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";

const { session } = vi.hoisted(() => ({
  session: { current: null as null | { adminId: string; email: string; fullName: string } },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/platform-auth", () => ({
  requirePlatformPage: async () => session.current,
}));

import {
  cancelPendingSubscriptionAction,
  getTenantSubscriptionSnapshot,
  recordManualSubscriptionPaymentAction,
} from "@/lib/actions/platform-manual-payments.actions";
import { getPlatformBillingOverview } from "@/lib/actions/platform-billing.actions";
import { checkPackageLimit } from "@/lib/pricing/limits";
import { resolveSubscriptionAccess } from "@/lib/billing/access";
import {
  addBillingInterval,
  normalizeManualPaymentInput,
  periodStartFor,
} from "@/lib/billing/manual-payments";
import { applyOverrideLimit } from "@/lib/billing/entitlement-overrides";

async function seedTenant(options: { locations?: number; name?: string } = {}) {
  const code = `BT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const tenant = await prisma.businessTenant.create({
    data: {
      code,
      name: options.name ?? "Manual Payment Test Business",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  for (let index = 0; index < (options.locations ?? 0); index += 1) {
    await prisma.location.create({
      data: { tenantId: tenant.id, name: `Location ${index}`, code: `L${index}`, status: "active" },
    });
  }
  return tenant;
}

async function annualBusinessPlan() {
  return prisma.zeliPlan.create({
    data: {
      code: `business-annual-${Math.random().toString(36).slice(2, 8)}`,
      name: "Business (Annual)",
      billingInterval: "year",
      price: 1825,
      currency: "GHS",
      usageAllowance: 2000,
      locationLimit: 3,
      staffLimit: 15,
      status: "active",
      isPublic: true,
    },
  });
}

function baseInput(tenant: { id: string; code: string }, planCode: string) {
  return {
    tenantId: tenant.id,
    tenantCode: tenant.code,
    planCode,
    paymentDateUnknown: true,
    referenceUnavailable: true,
    confirmationBasis: "owner_attested",
    reason: "Platform owner confirmed the annual payment was received offline.",
    typedConfirmation: tenant.code,
    requestId: `test-${Math.random().toString(36).slice(2)}`,
  };
}

beforeEach(async () => {
  await cleanDatabase();
  // A real platform administrator row: PlatformAuditLog.actorId is a foreign
  // key, and durable audit evidence is only meaningful when it names an
  // operator that actually exists.
  const admin = await prisma.platformSuperAdmin.create({
    data: {
      email: "owner@test.local",
      fullName: "Platform Owner",
      passwordHash: "not-used-by-these-tests",
    },
  });
  session.current = { adminId: admin.id, email: admin.email, fullName: admin.fullName };
});

describe("manual payment period arithmetic", () => {
  it("adds one calendar year, not 365 days", () => {
    const start = new Date("2026-11-30T10:15:00.000Z");
    expect(addBillingInterval(start, "year").toISOString()).toBe("2027-11-30T10:15:00.000Z");
  });

  it("clamps 29 February to the last day of a non-leap February", () => {
    const start = new Date("2028-02-29T00:00:00.000Z");
    expect(addBillingInterval(start, "year").toISOString()).toBe("2029-02-28T00:00:00.000Z");
  });

  it("extends from a live period end instead of starting a parallel period", () => {
    const now = new Date("2026-11-30T00:00:00.000Z");
    const liveEnd = new Date("2027-03-01T00:00:00.000Z");
    expect(periodStartFor(now, { planCode: "business-annual", periodEnd: liveEnd }, "business-annual").toISOString()).toBe(
      "2027-03-01T00:00:00.000Z"
    );
    expect(periodStartFor(now, { planCode: "other", periodEnd: liveEnd }, "business-annual").toISOString()).toBe(
      now.toISOString()
    );
  });
});

describe("manual payment input normalization", () => {
  it("keeps an unknown date and an unavailable reference as unknown", () => {
    const result = normalizeManualPaymentInput({
      tenantId: "t1",
      tenantCode: "BIK-HQ-001",
      planCode: "business-annual",
      paymentDateUnknown: true,
      referenceUnavailable: true,
      confirmationBasis: "owner_attested",
      reason: "Owner confirmed the payment.",
      typedConfirmation: "bik-hq-001",
    });
    expect(result.ok).toBe(true);
    expect(result.value?.paidAt).toBeNull();
    expect(result.value?.paymentDateUnknown).toBe(true);
    expect(result.value?.reference).toBeNull();
    expect(result.value?.referenceUnavailable).toBe(true);
  });

  it("rejects a future payment date and a missing typed confirmation", () => {
    const future = normalizeManualPaymentInput({
      tenantId: "t1",
      tenantCode: "BIK-HQ-001",
      planCode: "business-annual",
      paymentDateUnknown: false,
      paymentDate: new Date(Date.now() + 86_400_000).toISOString(),
      confirmationBasis: "owner_attested",
      reason: "Owner confirmed the payment.",
      typedConfirmation: "BIK-HQ-001",
    });
    expect(future.ok).toBe(false);
    expect(future.error).toBe("payment_date_in_future");

    const mismatch = normalizeManualPaymentInput({
      tenantId: "t1",
      tenantCode: "BIK-HQ-001",
      planCode: "business-annual",
      confirmationBasis: "owner_attested",
      reason: "Owner confirmed the payment.",
      typedConfirmation: "WRONG",
    });
    expect(mismatch.error).toBe("confirmation_mismatch");
  });

  it("never lets an exception lower a published limit", () => {
    expect(applyOverrideLimit(3, { grantedLimit: 6 })).toBe(6);
    expect(applyOverrideLimit(3, { grantedLimit: 2 })).toBe(3);
    expect(applyOverrideLimit(null, { grantedLimit: 6 })).toBeNull();
  });
});

describe("manual subscription payment activation", () => {
  it("records an owner-attested annual payment and activates the package atomically", async () => {
    const tenant = await seedTenant({ name: "BIK Prestige Enterprise" });
    const plan = await annualBusinessPlan();

    const result = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(result.ok).toBe(true);
    expect(result.subscriptionId).toBeTruthy();

    const subscription = await prisma.zeliSubscription.findUniqueOrThrow({
      where: { id: result.subscriptionId! },
      include: { manualPayment: true, plan: true },
    });
    expect(subscription.status).toBe("active");
    expect(subscription.paymentSource).toBe("manual");
    expect(subscription.provider).toBe("manual");
    expect(subscription.providerReference.startsWith("manual:")).toBe(true);
    expect(subscription.paidAt).toBeNull();
    expect(subscription.billingTerm).toBe("annual");
    expect(Number(subscription.amount)).toBe(1825);
    expect(subscription.periodStart).not.toBeNull();
    expect(subscription.periodEnd).not.toBeNull();
    expect(
      subscription.periodEnd!.toISOString().slice(0, 10) >
        subscription.periodStart!.toISOString().slice(0, 10)
    ).toBe(true);
    expect(subscription.manualPayment?.paymentDateUnknown).toBe(true);
    expect(subscription.manualPayment?.referenceUnavailable).toBe(true);
    expect(subscription.manualPayment?.confirmationBasis).toBe("owner_attested");
    expect(subscription.manualPayment?.confirmedByEmail).toBe("owner@test.local");

    // The business sees paid access immediately.
    const access = await resolveSubscriptionAccess(tenant.id);
    expect(access.reason).toBe("active");
    expect(access.operable).toBe(true);

    // The payment appears in platform reporting as manual cash, not as a
    // provider timestamp.
    const overview = await getPlatformBillingOverview();
    expect(overview.collectedCash).toBe(1825);
    const row = overview.payments.find((payment) => payment.reference === subscription.providerReference);
    expect(row?.paymentSource).toBe("manual");
    expect(row?.paidAt).toBeNull();
    expect(row?.paymentDateUnknown).toBe(true);
  });

  it("refuses a second manual payment that would overlap the same live period", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();
    const first = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(first.ok).toBe(true);

    const second = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(second.ok).toBe(false);
    expect(second.error).toMatch(/already covers this business/i);
  });

  it("requires the exact business code before activating", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();
    const result = await recordManualSubscriptionPaymentAction({
      ...baseInput(tenant, plan.code),
      typedConfirmation: tenant.code.toLowerCase(),
    });
    // Lower-case confirmation is accepted because the comparison is explicit
    // and case-insensitive, but a different code is not.
    expect(result.ok).toBe(true);

    const other = await seedTenant();
    const mismatch = await recordManualSubscriptionPaymentAction({
      ...baseInput(other, plan.code),
      typedConfirmation: tenant.code,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.error).toMatch(/business code/i);
  });
});

describe("tenant-specific location exception", () => {
  it("allows the approved six locations and blocks the seventh without changing the package", async () => {
    const tenant = await seedTenant({ locations: 6 });
    const plan = await annualBusinessPlan();

    const result = await recordManualSubscriptionPaymentAction({
      ...baseInput(tenant, plan.code),
      override: {
        grant: true,
        grantedLimit: 6,
        scope: "The six existing locations",
        reason: "Platform owner approved six locations for the annual Business term.",
      },
    });
    expect(result.ok).toBe(true);
    expect(result.overrideGranted).toBe(true);

    const override = await prisma.subscriptionEntitlementOverride.findFirstOrThrow({
      where: { tenantId: tenant.id, feature: "locations" },
    });
    expect(override.baseLimit).toBe(3);
    expect(override.grantedLimit).toBe(6);
    expect(override.status).toBe("active");

    // The published package is untouched.
    const storedPlan = await prisma.zeliPlan.findUniqueOrThrow({ where: { id: plan.id } });
    expect(storedPlan.locationLimit).toBe(3);

    // A different business on the same package keeps the global limit.
    const other = await seedTenant({ locations: 4 });
    const otherSubscription = await recordManualSubscriptionPaymentAction(baseInput(other, plan.code));
    expect(otherSubscription.ok).toBe(true);
    const otherCheck = await checkPackageLimit(other.id, "locations");
    expect(otherCheck.limit).toBe(3);
    expect(otherCheck.allowed).toBe(false);

    const check = await checkPackageLimit(tenant.id, "locations");
    expect(check.limit).toBe(6);
    expect(check.allowed).toBe(false); // six of six used: a seventh is blocked
    expect(check.override?.grantedLimit).toBe(6);
  });

  it("stops applying the exception once it ends", async () => {
    const tenant = await seedTenant({ locations: 6 });
    const plan = await annualBusinessPlan();
    const result = await recordManualSubscriptionPaymentAction({
      ...baseInput(tenant, plan.code),
      override: {
        grant: true,
        grantedLimit: 6,
        reason: "Platform owner approved six locations for the annual Business term.",
      },
    });
    expect(result.ok).toBe(true);

    await prisma.subscriptionEntitlementOverride.updateMany({
      where: { tenantId: tenant.id },
      data: { effectiveTo: new Date(Date.now() - 60_000) },
    });

    const check = await checkPackageLimit(tenant.id, "locations");
    expect(check.limit).toBe(3);
    expect(check.override).toBeNull();
  });

  it("refuses an exception that is not above the package limit", async () => {
    const tenant = await seedTenant({ locations: 2 });
    const plan = await annualBusinessPlan();
    const result = await recordManualSubscriptionPaymentAction({
      ...baseInput(tenant, plan.code),
      override: { grant: true, grantedLimit: 3, reason: "Owner approved a larger allowance." },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/exception/i);
  });
});

describe("manual activation audit durability", () => {
  it("writes the payment, activation and exception evidence inside the activation", async () => {
    const tenant = await seedTenant({ locations: 6 });
    const plan = await annualBusinessPlan();

    const result = await recordManualSubscriptionPaymentAction({
      ...baseInput(tenant, plan.code),
      override: {
        grant: true,
        grantedLimit: 6,
        reason: "Platform owner approved six locations for the annual Business term.",
      },
    });
    expect(result.ok).toBe(true);

    const events = await prisma.platformAuditLog.findMany({
      where: { tenantId: tenant.id },
      select: { action: true, entityType: true },
    });
    expect(events.map((event) => event.action).sort()).toEqual([
      "subscription.activated",
      "subscription.entitlement_override_granted",
      "subscription.manual_payment_recorded",
    ]);
  });

  it("rolls the whole activation back when its audit evidence cannot be stored", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();

    // An operator id with no PlatformSuperAdmin row makes the in-transaction
    // audit insert violate its foreign key: exactly the failure mode where the
    // old code committed the entitlement and silently lost the evidence.
    session.current = {
      adminId: "no-such-platform-admin",
      email: "owner@test.local",
      fullName: "Owner",
    };

    const result = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(result.ok).toBe(false);

    expect(await prisma.manualSubscriptionPayment.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.zeliSubscription.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.zeliEntitlement.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.platformAuditLog.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});

describe("manual activation against existing periods", () => {
  it("is not blocked by a stale pending checkout once the package is active", async () => {
    const tenant = await seedTenant({ locations: 2 });
    const plan = await annualBusinessPlan();
    await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        status: "pending_payment",
        provider: "paystack",
        providerReference: `pending-${Math.random().toString(36).slice(2)}`,
        amount: 1825,
        billingTerm: "annual",
        pendingKey: `pending-key-${Math.random().toString(36).slice(2)}`,
      },
    });

    const result = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(result.ok).toBe(true);

    // The leftover checkout must not keep the business in "payment required".
    const access = await resolveSubscriptionAccess(tenant.id);
    expect(access.reason).toBe("active");
    const limit = await checkPackageLimit(tenant.id, "locations");
    expect(limit.reason).not.toBe("payment_required");
    expect(limit.allowed).toBe(true);
  });

  it("does not shorten an entitlement another valid grant already extends further", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();
    const laterExpiry = new Date(Date.now() + 3 * 365 * 24 * 60 * 60 * 1000);
    await prisma.zeliEntitlement.create({
      data: {
        tenantId: tenant.id,
        featureKey: "zeli_analytics",
        status: "active",
        source: "subscription",
        reason: "A longer provider-confirmed period already covers this business.",
        startsAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        expiresAt: laterExpiry,
      },
    });

    const result = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(result.ok).toBe(true);

    const entitlement = await prisma.zeliEntitlement.findUniqueOrThrow({
      where: { tenantId_featureKey: { tenantId: tenant.id, featureKey: "zeli_analytics" } },
    });
    expect(entitlement.expiresAt?.getTime()).toBe(laterExpiry.getTime());
  });

  it("never shortens a live paid subscription with the same package", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();
    const liveEnd = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    const live = await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        status: "active",
        provider: "paystack",
        providerReference: `ZELI-${Math.random().toString(36).slice(2)}`,
        amount: 1825,
        billingTerm: "annual",
        periodStart: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        periodEnd: liveEnd,
        paidAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        periodGranted: true,
      },
    });

    // A renewal for the same package extends from the live period end instead
    // of replacing it, so no paid day is lost and no day is granted twice.
    const result = await recordManualSubscriptionPaymentAction(baseInput(tenant, plan.code));
    expect(result.ok).toBe(true);

    const renewed = await prisma.zeliSubscription.findUniqueOrThrow({
      where: { id: result.subscriptionId! },
    });
    expect(renewed.periodStart!.getTime()).toBe(liveEnd.getTime());
    expect(renewed.periodEnd!.getTime()).toBe(addBillingInterval(liveEnd, "year").getTime());

    const retired = await prisma.zeliSubscription.findUniqueOrThrow({ where: { id: live.id } });
    expect(retired.status).toBe("superseded");
    expect(retired.periodEnd!.getTime()).toBe(liveEnd.getTime());
  });
});

describe("pending payment lifecycle", () => {
  it("cancels a stale pending payment with a reason and keeps its history", async () => {
    const tenant = await seedTenant();
    const plan = await annualBusinessPlan();
    const pending = await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        status: "pending_payment",
        provider: "paystack",
        providerReference: `pending-${Math.random().toString(36).slice(2)}`,
        amount: 1825,
        billingTerm: "annual",
        pendingKey: `pending-key-${Math.random().toString(36).slice(2)}`,
      },
    });

    const cancelled = await cancelPendingSubscriptionAction({
      subscriptionId: pending.id,
      tenantCode: tenant.code,
      reason: "Business confirmed it will pay directly; stale checkout retired.",
      typedConfirmation: tenant.code,
    });
    expect(cancelled.ok).toBe(true);

    const stored = await prisma.zeliSubscription.findUniqueOrThrow({ where: { id: pending.id } });
    expect(stored.status).toBe("cancelled");
    expect(stored.failureReason).toMatch(/stale checkout retired/i);

    const again = await cancelPendingSubscriptionAction({
      subscriptionId: pending.id,
      tenantCode: tenant.code,
      reason: "Business confirmed it will pay directly; stale checkout retired.",
      typedConfirmation: tenant.code,
    });
    expect(again.ok).toBe(false);

    const snapshot = await getTenantSubscriptionSnapshot(tenant.id);
    expect(snapshot.subscriptions[0]?.status).toBe("cancelled");
  });
});
