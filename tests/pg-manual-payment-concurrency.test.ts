/**
 * PostgreSQL concurrency proof for manual subscription activation.
 *
 * Two platform submissions for the same business, carrying *different* request
 * ids, reach the action at the same moment over independent pooled connections.
 * Without serialisation both transactions read "no live period" under READ
 * COMMITTED and commit overlapping active periods plus two confirmed manual
 * payments for the same term.
 *
 * The action takes a transaction-scoped advisory lock on the business, so the
 * second submission observes the first one's committed state and is refused by
 * the existing duplicate guard. Exactly one activation may survive.
 *
 * Run with:
 *   DATABASE_URL=$PG_URL PG_DATABASE_URL=$PG_URL \
 *   PG_TEST_CONFIRM=DISPOSABLE_TEST_DATABASE \
 *     npx vitest run --config vitest.pg.config.ts tests/pg-manual-payment-concurrency.test.ts
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./pg-setup";

const { session } = vi.hoisted(() => ({
  session: { current: null as null | { adminId: string; email: string; fullName: string } },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/platform-auth", () => ({
  requirePlatformPage: async () => session.current,
}));

import { recordManualSubscriptionPaymentAction } from "@/lib/actions/platform-manual-payments.actions";

async function seedBusinessWithAnnualPlan() {
  const tenant = await prisma.businessTenant.create({
    data: {
      code: `BIK-PG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      name: "BIK Prestige Enterprise (concurrency probe)",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
    },
  });
  const plan = await prisma.zeliPlan.create({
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
  return { tenant, plan };
}

function input(tenant: { id: string; code: string }, planCode: string, requestId: string) {
  return {
    tenantId: tenant.id,
    tenantCode: tenant.code,
    planCode,
    paymentDateUnknown: true,
    referenceUnavailable: true,
    confirmationBasis: "owner_attested",
    reason: "Platform owner confirmed the annual payment was received offline.",
    typedConfirmation: tenant.code,
    requestId,
  };
}

beforeEach(async () => {
  await cleanDatabase();
  const admin = await prisma.platformSuperAdmin.create({
    data: {
      email: `owner-${Math.random().toString(36).slice(2, 8)}@pg.test.local`,
      fullName: "Platform Owner",
      passwordHash: "not-used-by-this-test",
    },
  });
  session.current = { adminId: admin.id, email: admin.email, fullName: admin.fullName };
});

describe("manual activation concurrency (PostgreSQL)", () => {
  it("commits exactly one activation and one confirmed payment for simultaneous submissions", async () => {
    const { tenant, plan } = await seedBusinessWithAnnualPlan();

    const [first, second] = await Promise.all([
      recordManualSubscriptionPaymentAction(input(tenant, plan.code, "concurrent-a")),
      recordManualSubscriptionPaymentAction(input(tenant, plan.code, "concurrent-b")),
    ]);

    const outcomes = [first, second];
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.error).toMatch(/already covers this business/i);

    const live = await prisma.zeliSubscription.findMany({
      where: { tenantId: tenant.id, status: { in: ["active", "grace_period"] } },
      select: { id: true, periodStart: true, periodEnd: true },
    });
    expect(live).toHaveLength(1);

    const confirmed = await prisma.manualSubscriptionPayment.count({
      where: { tenantId: tenant.id, status: "confirmed" },
    });
    expect(confirmed).toBe(1);

    // No second period may start before the winner's period ends.
    const [winner] = live;
    const overlapping = await prisma.zeliSubscription.count({
      where: {
        tenantId: tenant.id,
        id: { not: winner.id },
        status: { in: ["active", "grace_period"] },
        periodStart: { lt: winner.periodEnd! },
        periodEnd: { gt: winner.periodStart! },
      },
    });
    expect(overlapping).toBe(0);
  });

  it("keeps the activation idempotent when the same request id is replayed", async () => {
    const { tenant, plan } = await seedBusinessWithAnnualPlan();

    const [first, replay] = await Promise.all([
      recordManualSubscriptionPaymentAction(input(tenant, plan.code, "same-request")),
      recordManualSubscriptionPaymentAction(input(tenant, plan.code, "same-request")),
    ]);

    expect([first, replay].filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(await prisma.manualSubscriptionPayment.count({ where: { tenantId: tenant.id } })).toBe(1);
    expect(
      await prisma.zeliSubscription.count({ where: { tenantId: tenant.id } })
    ).toBe(1);
  });
});
