import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

import { enforcePaidOperations } from "@/lib/tenant";
import { resolveSubscriptionAccess } from "@/lib/billing/access";

async function pendingTenant(name: string) {
  const t = await prisma.businessTenant.create({
    data: {
      code: `BT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      name,
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
    },
  });
  const p = await prisma.zeliPlan.create({
    data: {
      code: `plan-${Math.random().toString(36).slice(2, 9)}`,
      name: "Synthetic",
      billingInterval: "month",
      price: 169,
      currency: "GHS",
      usageAllowance: 10,
      status: "active",
      isPublic: true,
    },
  });
  await prisma.zeliSubscription.create({
    data: {
      tenantId: t.id,
      planId: p.id,
      status: "pending_payment",
      providerReference: `ZELI-${Math.random().toString(16).slice(2)}`,
      amount: 169,
      currency: "GHS",
      periodStart: new Date(),
      periodEnd: null,
    },
  });
  return t;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("paid-operations gate and exemption", () => {
  it("still redirects an unpaid ordinary tenant to billing", async () => {
    const t = await pendingTenant("Ordinary Unpaid");
    await expect(enforcePaidOperations(t.id)).rejects.toThrow(
      "REDIRECT:/admin/billing?payment=required"
    );
  });

  it("lets an exempt tenant operate without creating a payment", async () => {
    const t = await pendingTenant("Exempt Unpaid");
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

    await expect(enforcePaidOperations(t.id)).resolves.toBeUndefined();
    const payments = await prisma.zeliPaymentEvent.count({ where: { tenantId: t.id } });
    expect(payments).toBe(0);
  });

  it("does not exempt any other tenant", async () => {
    const exempt = await pendingTenant("Exempt One");
    const other = await pendingTenant("Other Unpaid");
    await prisma.businessTenant.update({
      where: { id: exempt.id },
      data: { subscriptionExempt: true },
    });
    await expect(enforcePaidOperations(exempt.id)).resolves.toBeUndefined();
    await expect(enforcePaidOperations(other.id)).rejects.toThrow("REDIRECT:");
  });
});

describe("sign-in subscription classification", () => {
  it("sends an unpaid ordinary owner to billing but never an exempt one", async () => {
    const ordinary = await pendingTenant("Ordinary Sign-in");
    const ordinaryAccess = await resolveSubscriptionAccess(ordinary.id);
    expect(ordinaryAccess.operable).toBe(false);
    expect(ordinaryAccess.billingRequired).toBe(true);
    expect(ordinaryAccess.reason).toBe("pending_payment");

    const exempt = await pendingTenant("Exempt Sign-in");
    await prisma.businessTenant.update({
      where: { id: exempt.id },
      data: {
        subscriptionExempt: true,
        subscriptionExemptionKind: "internal_testing",
        subscriptionExemptionReason: "Internal testing account",
      },
    });
    const exemptAccess = await resolveSubscriptionAccess(exempt.id);
    expect(exemptAccess.operable).toBe(true);
    expect(exemptAccess.billingRequired).toBe(false);
    expect(exemptAccess.reason).toBe("demo_exempt");
  });
});
