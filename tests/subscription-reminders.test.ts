/**
 * Subscription expiry and pre-restriction reminders.
 *
 * The sweep is the only writer of these notifications, so these tests pin the
 * two properties the task requires: a reminder is due exactly when the
 * configured day offset matches, and the same reminder is never delivered
 * twice for the same paid period — across restarts, instances and repeated
 * sweeps. Email is a best-effort second channel and must never be the reason a
 * reminder duplicates or the sweep fails.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, cleanDatabase, createTestTenant, createTestAdmin } from "./setup";
import { runSubscriptionReminderSweep, REMINDER_LEASE_KEY } from "@/lib/billing/reminders";

const DAY = 24 * 60 * 60 * 1000;

// The email channel is stubbed: these tests are about reminder decisions and
// dedupe, and no real provider call may ever leave the process.
const sendCalls: { to: string; subject: string }[] = [];
vi.mock("@/lib/email/resend", () => ({
  emailConfigStatus: () => ({
    configured: Boolean(process.env.RESEND_API_KEY),
    deliveryDisabled: false,
  }),
  sendTransactionalEmail: async (input: { to: string; subject: string }) => {
    sendCalls.push({ to: input.to, subject: input.subject });
    return { id: "email_test" };
  },
}));

async function plan() {
  return prisma.zeliPlan.upsert({
    where: { code: "test-growth" },
    create: {
      code: "test-growth",
      name: "Growth",
      billingInterval: "month",
      price: 19900,
      currency: "GHS",
      status: "active",
      isPublic: true,
      usageAllowance: 600,
    },
    update: {},
  });
}

async function subscriptionAt(daysToExpiry: number, options: {
  status?: string;
  graceEndsAt?: Date | null;
} = {}) {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
  await createTestAdmin({ tenantId: tenant.id, subscription: false });
  const p = await plan();
  const now = Date.now();
  const subscription = await prisma.zeliSubscription.create({
    data: {
      tenantId: tenant.id,
      planId: p.id,
      status: options.status ?? "active",
      amount: 19900,
      currency: "GHS",
      paidAt: new Date(now - 20 * DAY),
      periodStart: new Date(now - 20 * DAY),
      periodEnd: new Date(now + daysToExpiry * DAY),
      graceEndsAt: options.graceEndsAt ?? null,
      providerReference: `REM-${Math.random().toString(36).slice(2, 10)}`,
    },
  });
  return { tenant, subscription };
}

function remindersFor(tenantId: string) {
  return prisma.tenantNotification.findMany({
    where: { tenantId, kind: "system" },
    orderBy: { createdAt: "asc" },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  sendCalls.length = 0;
  vi.unstubAllEnvs();
  vi.stubEnv("MAACASH_SUBSCRIPTION_REMINDER_DAYS", "7,3,1,0");
  vi.stubEnv("MAACASH_SUBSCRIPTION_PRELOCK_REMINDER_DAYS", "3");
});

describe("subscription reminder sweep", () => {
  it("creates the reminder that is due today and nothing else", async () => {
    const { tenant } = await subscriptionAt(3);

    await expect(runSubscriptionReminderSweep()).resolves.toBe(1);

    const rows = await remindersFor(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toMatch(/expires in 3 days/i);
    expect(rows[0].severity).toBe("attention");
    // The reminder points at the page that fixes the problem.
    expect(rows[0].href).toBe("/admin/billing");
    // No customer data, no payment reference: the body is safe to display.
    expect(rows[0].body).not.toMatch(/REM-/);
  });

  it("uses a critical severity on the final day", async () => {
    const { tenant } = await subscriptionAt(0);

    await runSubscriptionReminderSweep();

    const rows = await remindersFor(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toMatch(/expires today/i);
    expect(rows[0].severity).toBe("critical");
  });

  it("stays silent on a day that is not in the schedule", async () => {
    const { tenant } = await subscriptionAt(5);

    await expect(runSubscriptionReminderSweep()).resolves.toBe(0);
    expect(await remindersFor(tenant.id)).toHaveLength(0);
  });

  it("never notifies twice for the same paid period", async () => {
    const { tenant } = await subscriptionAt(3);

    const first = await runSubscriptionReminderSweep();
    const second = await runSubscriptionReminderSweep();

    expect(first).toBe(1);
    // The dedupe key suppresses the repeat, and the sweep reports only what a
    // caller could actually observe.
    expect(second).toBe(0);
    expect(await remindersFor(tenant.id)).toHaveLength(1);
  });

  it("reminds once per period when the package is renewed", async () => {
    const { tenant, subscription } = await subscriptionAt(3);
    await runSubscriptionReminderSweep();
    expect(await remindersFor(tenant.id)).toHaveLength(1);

    // A renewal moves the period, which schedules its own reminders for the
    // new period — a different period, therefore not a duplicate.
    await prisma.zeliSubscription.update({
      where: { id: subscription.id },
      data: {
        periodStart: new Date(),
        periodEnd: new Date(Date.now() + 7 * DAY),
      },
    });
    const renewed = await runSubscriptionReminderSweep();
    expect(renewed).toBe(1);
    expect(await remindersFor(tenant.id)).toHaveLength(2);
  });

  it("warns before restriction once the paid period has ended", async () => {
    // Period ended yesterday; the five-day grace window closes in two days,
    // inside the default three-day pre-restriction window.
    const { tenant } = await subscriptionAt(-1, {
      status: "grace_period",
      graceEndsAt: new Date(Date.now() + 2 * DAY),
    });

    const dispatched = await runSubscriptionReminderSweep();
    expect(dispatched).toBe(1);

    const rows = await remindersFor(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toMatch(/restricted in 2 days/i);
    // The warning reassures the owner that nothing is deleted.
    expect(rows[0].body).toMatch(/nothing is deleted/i);
  });

  it("does not warn before restriction while the paid period is still running", async () => {
    const { tenant } = await subscriptionAt(3, {
      graceEndsAt: new Date(Date.now() + 8 * DAY),
    });

    await runSubscriptionReminderSweep();

    const rows = await remindersFor(tenant.id);
    expect(rows.some((row) => row.title.includes("restricted"))).toBe(false);
  });

  it("ignores subscriptions that are not operating", async () => {
    for (const status of ["cancelled", "expired", "refunded", "failed", "suspended"]) {
      await subscriptionAt(3, { status });
    }

    await expect(runSubscriptionReminderSweep()).resolves.toBe(0);
    expect(await prisma.tenantNotification.count()).toBe(0);
  });

  it("skips a subscription with no period to warn about", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
    const p = await plan();
    await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: p.id,
        status: "active",
        amount: 19900,
        currency: "GHS",
        periodEnd: null,
        providerReference: `REM-NOPERIOD-${Math.random().toString(36).slice(2, 8)}`,
      },
    });

    await expect(runSubscriptionReminderSweep()).resolves.toBe(0);
    expect(await remindersFor(tenant.id)).toHaveLength(0);
  });

  it("emails the tenant administrators once per new reminder", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const { tenant } = await subscriptionAt(3);
    const admins = await prisma.user.findMany({ where: { tenantId: tenant.id, role: "admin" } });
    expect(admins.length).toBeGreaterThan(0);

    await runSubscriptionReminderSweep();
    expect(sendCalls).toHaveLength(admins.length);

    // A repeat sweep is a no-op for both channels.
    sendCalls.length = 0;
    await runSubscriptionReminderSweep();
    expect(sendCalls).toHaveLength(0);
  });

  it("still records the in-app reminder when email delivery is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const { tenant } = await subscriptionAt(3);

    await expect(runSubscriptionReminderSweep()).resolves.toBe(1);
    expect(sendCalls).toHaveLength(0);
    expect(await remindersFor(tenant.id)).toHaveLength(1);
  });

  it("does not run a concurrent sweep while another instance holds the lease", async () => {
    const { tenant } = await subscriptionAt(3);
    // Simulate another instance: the lease row exists and is live.
    await prisma.systemJobLease.upsert({
      where: { key: REMINDER_LEASE_KEY },
      create: {
        key: REMINDER_LEASE_KEY,
        ownerId: "another-instance",
        status: "running",
        acquiredAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
      },
      update: {
        ownerId: "another-instance",
        status: "running",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(runSubscriptionReminderSweep()).resolves.toBe(0);
    expect(await remindersFor(tenant.id)).toHaveLength(0);
  });
});
