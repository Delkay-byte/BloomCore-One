/**
 * Subscription exemption is a persistent, platform-granted tenant property.
 * These tests exercise the real server actions against synthetic tenants.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";

const { platformHolder, ctxHolder } = vi.hoisted(() => ({
  platformHolder: { current: null as null | Record<string, unknown> },
  ctxHolder: { current: null as null | Record<string, unknown> },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/tenant", () => ({
  requireTenantAdmin: async () => ctxHolder.current,
  requireTenantAdminMomo: async () => ctxHolder.current,
}));
vi.mock("@/lib/platform-auth", () => ({
  requirePlatformAdmin: async () => {
    if (!platformHolder.current) throw new Error("Not authenticated");
    return platformHolder.current;
  },
}));
vi.mock("@/lib/security/rate-limit", () => ({
  consumeRateLimit: async () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  retryAfterSeconds: () => 1,
}));

import { setTenantSubscriptionExemption } from "@/lib/actions/platform.actions";
import { getBillingOverview, startBillingPaymentAction } from "@/lib/actions/billing.actions";
import { loadSubscriptionExemption, isSubscriptionExempt } from "@/lib/billing/exemption";
import { checkPackageLimit } from "@/lib/pricing/limits";

async function tenant(name: string) {
  return prisma.businessTenant.create({
    data: {
      code: `BT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      name,
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: false,
    },
  });
}

async function admin(tenantId: string, email: string) {
  return prisma.user.create({
    data: {
      tenantId,
      email,
      fullName: "Synthetic Owner",
      role: "admin",
      status: "active",
      passwordHash: "unused",
    },
  });
}

async function plan(locationLimit = 1) {
  return prisma.zeliPlan.create({
    data: {
      code: `plan-${Math.random().toString(36).slice(2, 9)}`,
      name: "Synthetic Business",
      billingInterval: "month",
      price: 169,
      currency: "GHS",
      locationLimit,
      staffLimit: 2,
      usageAllowance: 10,
      status: "active",
      isPublic: true,
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  const platformAdmin = await prisma.platformSuperAdmin.create({
    data: {
      email: `platform-${Math.random().toString(16).slice(2)}@example.test`,
      fullName: "Synthetic Platform Operator",
      passwordHash: "unused",
      status: "active",
    },
  });
  platformHolder.current = {
    adminId: platformAdmin.id,
    email: platformAdmin.email,
    forcePasswordReset: false,
  };
  ctxHolder.current = null;
});

describe("platform-controlled subscription exemption", () => {
  it("grants and revokes a persistent exemption with an audit trail", async () => {
    const t = await tenant("Internal Testing Account");
    const a = await admin(t.id, "owner-testing@example.test");
    ctxHolder.current = { tenantId: t.id, userId: a.id, role: "admin", tenantName: t.name };

    const grant = await setTenantSubscriptionExemption(t.id, {
      exempt: true,
      kind: "internal_testing",
      reason: "MaaCash internal testing and demonstration",
    });
    expect(grant.success).toBe(true);

    const stored = await prisma.businessTenant.findUniqueOrThrow({ where: { id: t.id } });
    expect(stored.subscriptionExempt).toBe(true);
    expect(stored.subscriptionExemptionKind).toBe("internal_testing");
    expect(stored.subscriptionExemptionReason).toContain("internal testing");
    expect(stored.subscriptionExemptionGrantedAt).not.toBeNull();
    expect(stored.subscriptionExemptionGrantedBy).toBe(platformHolder.current!.adminId);

    const audit = await prisma.platformAuditLog.findFirst({
      where: { tenantId: t.id, action: "tenant.subscription_exemption_changed" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit?.reason).toContain("internal testing");
    expect(audit?.details).toContain("internal_testing");
    expect(audit?.actorId).toBe(platformHolder.current!.adminId);

    const exemption = await loadSubscriptionExemption(t.id);
    expect(exemption).toMatchObject({
      active: true,
      kind: "internal_testing",
      grantedBy: platformHolder.current!.adminId,
    });
    expect(await isSubscriptionExempt(t.id)).toBe(true);

    const revoke = await setTenantSubscriptionExemption(t.id, {
      exempt: false,
      reason: "Demonstration finished; restore normal billing",
    });
    expect(revoke.success).toBe(true);
    const cleared = await prisma.businessTenant.findUniqueOrThrow({ where: { id: t.id } });
    expect(cleared.subscriptionExempt).toBe(false);
    expect(cleared.subscriptionExemptionKind).toBeNull();
    expect(cleared.subscriptionExemptionGrantedAt).toBeNull();
    expect(cleared.subscriptionExemptionGrantedBy).toBeNull();
    expect((await loadSubscriptionExemption(t.id)).active).toBe(false);
  });

  it("scopes the exemption to one tenant and leaves ordinary billing untouched", async () => {
    const exemptTenant = await tenant("Internal Demonstration");
    const ordinary = await tenant("Ordinary Customer");
    await setTenantSubscriptionExemption(exemptTenant.id, {
      exempt: true,
      kind: "internal_demonstration",
      reason: "Demonstration environment",
    });

    expect(await isSubscriptionExempt(exemptTenant.id)).toBe(true);
    expect(await isSubscriptionExempt(ordinary.id)).toBe(false);
    const ordinaryRow = await prisma.businessTenant.findUniqueOrThrow({ where: { id: ordinary.id } });
    expect(ordinaryRow.subscriptionExempt).toBe(false);
    expect(ordinaryRow.subscriptionExemptionKind).toBeNull();
  });

  it("refuses an exemption without a kind, a reason, or a real change", async () => {
    const t = await tenant("Validation Tenant");
    await expect(
      setTenantSubscriptionExemption(t.id, { exempt: true, reason: "valid reason" })
    ).resolves.toMatchObject({ success: false });
    await expect(
      setTenantSubscriptionExemption(t.id, {
        exempt: true,
        kind: "internal_testing",
        reason: "no",
      })
    ).resolves.toMatchObject({ success: false });
    await expect(
      setTenantSubscriptionExemption(t.id, {
        exempt: true,
        kind: "internal_testing",
        reason: "Valid reason",
      })
    ).resolves.toMatchObject({ success: true });
    await expect(
      setTenantSubscriptionExemption(t.id, {
        exempt: true,
        kind: "internal_testing",
        reason: "Valid reason",
      })
    ).resolves.toMatchObject({ success: false });
  });

  it("never starts a charge and reports the account as exempt", async () => {
    const t = await tenant("Exempt Checkout");
    const a = await admin(t.id, "exempt-checkout@example.test");
    ctxHolder.current = { tenantId: t.id, userId: a.id, role: "admin", tenantName: t.name };
    await setTenantSubscriptionExemption(t.id, {
      exempt: true,
      kind: "internal_testing",
      reason: "Internal testing account",
    });

    const payment = await startBillingPaymentAction({
      planCode: "starter",
      method: "hosted",
    });
    expect(payment.ok).toBe(false);
    if (!payment.ok) {
      expect(payment.state).toBe("closed");
      expect(payment.error).toContain("subscription-exempt");
    }

    const overview = await getBillingOverview();
    expect(overview.status).toBe("exempt");
    expect(overview.lifecycle).toBe("active");
    expect(overview.paymentsAvailable).toBe(false);
    expect(overview.payableSubscriptionId).toBeNull();
    expect(overview.exemption).toMatchObject({ active: true, kind: "internal_testing" });
  });

  it("does not count package limits against an exempt tenant", async () => {
    const t = await tenant("Exempt Limits");
    const a = await admin(t.id, "exempt-limits@example.test");
    ctxHolder.current = { tenantId: t.id, userId: a.id, role: "admin", tenantName: t.name };
    const p = await plan(1);
    await prisma.zeliSubscription.create({
      data: {
        tenantId: t.id,
        planId: p.id,
        status: "active",
        providerReference: `ZELI-${Math.random().toString(16).slice(2)}`,
        amount: 169,
        currency: "GHS",
        periodStart: new Date(Date.now() - 86400000),
        periodEnd: new Date(Date.now() + 86400000),
        paidAt: new Date(),
      },
    });
    await prisma.location.create({
      data: { tenantId: t.id, name: "Existing", code: "LOC-AAAAAA", status: "active" },
    });

    const before = await checkPackageLimit(t.id, "locations");
    expect(before.allowed).toBe(false);

    await prisma.businessTenant.update({
      where: { id: t.id },
      data: {
        subscriptionExempt: true,
        subscriptionExemptionKind: "internal_testing",
        subscriptionExemptionReason: "Internal testing account",
        subscriptionExemptionGrantedAt: new Date(),
        subscriptionExemptionGrantedBy: "platform-test-admin",
      },
    });
    const after = await checkPackageLimit(t.id, "locations");
    expect(after.allowed).toBe(true);
    expect(after.limit).toBeNull();
  });
});
