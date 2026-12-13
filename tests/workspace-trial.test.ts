/**
 * Fourteen-day workspace trial.
 *
 * One ordinary trial per new business, explicit activation, server-recorded
 * timestamps, selected-package limits, no fabricated subscription, conversion
 * only from verified payment code, and read-only behaviour after expiry.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";
import {
  TRIAL_DURATION_MS,
  activeWorkspaceTrial,
  convertWorkspaceTrialTx,
  expireWorkspaceTrial,
  formatTrialDateTime,
  getWorkspaceTrialOverview,
  grantExceptionalWorkspaceTrial,
  startWorkspaceTrial,
} from "@/lib/billing/workspace-trial";
import { resolveActorSubscriptionAccess } from "@/lib/billing/access";
import { packageLimitFor } from "@/lib/pricing/limits";
import { fulfilPaidSubscription } from "@/lib/payments/zeli-subscriptions";

const DAY = 24 * 60 * 60 * 1000;

async function plan(code = "trial-starter", limits: { locations?: number | null; staff?: number | null } = {}) {
  return prisma.zeliPlan.create({
    data: {
      code,
      name: code === "trial-starter" ? "Starter" : "Growth",
      billingInterval: "month",
      price: 9900,
      currency: "GHS",
      status: "active",
      isPublic: true,
      locationLimit: limits.locations === undefined ? 2 : limits.locations,
      staffLimit: limits.staff === undefined ? 5 : limits.staff,
      usageAllowance: 200,
    },
  });
}

async function newBusiness() {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false, name: "Trial Business" });
  const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
  return { tenant, admin };
}

beforeEach(async () => {
  await cleanDatabase();
  delete process.env.MAACASH_DEMO_TENANT_CODES;
});

describe("trial activation", () => {
  it("activates exactly 14 x 24 hours from the server timestamp", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const now = new Date("2026-12-13T10:15:00.000Z");

    const result = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code, now });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: result.trial.id } });
    expect(row.status).toBe("active");
    expect(row.startedAt!.toISOString()).toBe(now.toISOString());
    expect(row.expiresAt!.getTime() - row.startedAt!.getTime()).toBe(TRIAL_DURATION_MS);
    expect(row.standardKey).toBe("standard");
    expect(row.activatedByUserId).toBe(admin.id);
    // No subscription or payment was invented for a trial.
    expect(await prisma.zeliSubscription.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("allows only the business owner administrator to start the ordinary trial", async () => {
    const { tenant, admin: owner } = await newBusiness();
    const p = await plan();
    const colleague = await createTestAdmin({ tenantId: tenant.id, subscription: false });
    // createTestAdmin makes the newest admin the primary; restore the owner.
    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { primaryAdminUserId: owner.id } });

    const refused = await startWorkspaceTrial({ tenantId: tenant.id, userId: colleague.id, planCode: p.code });
    expect(refused.ok).toBe(false);
    const overview = await getWorkspaceTrialOverview(tenant.id, colleague.id);
    expect(overview.eligible).toBe(false);
    expect((await startWorkspaceTrial({ tenantId: tenant.id, userId: owner.id, planCode: p.code })).ok).toBe(true);
  });

  it("requires a verified administrator email", async () => {    const { tenant, admin } = await newBusiness();
    const p = await plan();
    await prisma.user.update({ where: { id: admin.id }, data: { emailVerified: false } });
    const result = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    expect(result.ok).toBe(false);
  });

  it("rejects a business with subscription history and an ineligible package", async () => {
    const paying = await createTestTenant({ momo: true, susu: false, subscription: true });
    const payingAdmin = await createTestAdmin({ tenantId: paying.id, subscription: false });
    const p = await plan();
    expect((await startWorkspaceTrial({ tenantId: paying.id, userId: payingAdmin.id, planCode: p.code })).ok).toBe(false);

    const { tenant, admin } = await newBusiness();
    expect((await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: "missing-plan" })).ok).toBe(false);
  });

  it("allows only one trial under concurrent activation requests", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code })
      )
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await prisma.workspaceTrial.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("cannot restart after expiry", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const old = new Date(Date.now() - 15 * DAY);
    const first = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code, now: old });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await expireWorkspaceTrial(first.trial.id);

    const second = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("already_used");
  });
});

describe("trial access", () => {
  it("grants the selected package's limits while active", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan("trial-limited", { locations: 1, staff: 2 });
    await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });

    const access = await resolveActorSubscriptionAccess(tenant.id, admin.id);
    expect(access.operable).toBe(true);
    expect(access.reason).toBe("trial");
    const limits = await packageLimitFor(tenant.id, "locations");
    expect(limits.limit).toBe(1);
    expect(limits.trial).toBe(true);
  });

  it("denies access after expiry even before the scheduler marks the row", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const old = new Date(Date.now() - 15 * DAY);
    const started = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code, now: old });
    expect(started.ok).toBe(true);

    // The row is still "active" in the database, but its end is in the past.
    expect((await prisma.workspaceTrial.findFirstOrThrow()).status).toBe("active");
    expect(await activeWorkspaceTrial(tenant.id)).toBeNull();
    const access = await resolveActorSubscriptionAccess(tenant.id, admin.id);
    expect(access.operable).toBe(false);
    expect(access.reason).toBe("trial_expired");
    expect(access.billingRequired).toBe(true);

    expect(await expireWorkspaceTrial((await prisma.workspaceTrial.findFirstOrThrow()).id)).toBe(true);
    expect((await prisma.workspaceTrial.findFirstOrThrow()).status).toBe("expired");
  });

  it("suspends trial-granted Zeli access at trial expiry even if its own expiry is later", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const started = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    if (!started.ok) throw new Error("trial did not start");
    const zeliBefore = await prisma.zeliEntitlement.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(zeliBefore.source).toBe("trial");
    expect(zeliBefore.status).toBe("active");

    // A deliberately divergent entitlement expiry: the trial is still the
    // authority for trial-sourced access.
    await prisma.workspaceTrial.update({
      where: { id: started.trial.id },
      data: { startedAt: new Date(Date.now() - 15 * DAY), expiresAt: new Date(Date.now() - DAY) },
    });
    expect(await expireWorkspaceTrial(started.trial.id)).toBe(true);

    const zeliAfter = await prisma.zeliEntitlement.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(zeliAfter.status).toBe("suspended");
    expect(zeliAfter.suspendedAt).not.toBeNull();
  });

  it("shows an exact Ghana-time expiry and never reports a lapsed row as active", async () => {
    expect(formatTrialDateTime(new Date("2026-12-13T23:30:00.000Z"))).toMatch(/23:30/);
    expect(formatTrialDateTime(new Date("2026-12-13T23:30:00.000Z"))).toMatch(/GMT/);

    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const old = new Date(Date.now() - 15 * DAY);
    await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code, now: old });
    const overview = await getWorkspaceTrialOverview(tenant.id, admin.id);
    expect(overview.status).toBe("expired");
    expect(overview.daysRemaining).toBe(0);
  });
});

describe("trial conversion", () => {  it("converts through the trusted paid-subscription path and ignores the duplicate webhook", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan("trial-convert", { locations: 3, staff: 8 });
    const started = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    if (!started.ok) throw new Error("trial did not start");
    const reference = `TRIAL-CONV-${Date.now()}`;
    await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: p.id,
        status: "pending_payment",
        amount: p.price,
        currency: "GHS",
        providerReference: reference,
      },
    });
    await prisma.workspaceTrialReminder.create({
      data: {
        trialId: started.trial.id,
        event: "trial_3d",
        recipientKey: "tenant",
        channel: "in_app",
        status: "pending",
        scheduledFor: new Date(),
      },
    });
    const transaction = {
      status: "success",
      reference,
      amount: Number(p.price) * 100,
      currency: "GHS",
      paidAt: new Date().toISOString(),
      customerCode: "cust_synthetic",
      metadata: {},
      id: 1,
    };

    const first = await fulfilPaidSubscription({
      reference,
      eventId: `test-event:${reference}`,
      eventType: "charge.success",
      transaction,
    });
    expect(first.decision).toBe("processed");

    const converted = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: started.trial.id } });
    expect(converted.status).toBe("converted");
    expect(converted.convertedAt).not.toBeNull();
    expect(converted.convertedSubscriptionId).not.toBeNull();
    expect((await prisma.workspaceTrialReminder.findFirstOrThrow()).status).toBe("suppressed");

    const duplicate = await fulfilPaidSubscription({
      reference,
      eventId: `test-event:${reference}`,
      eventType: "charge.success",
      transaction,
    });
    expect(duplicate.decision).toBe("ignored");
    expect(await prisma.workspaceTrial.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("leaves the trial active and its end unchanged when a payment is only pending", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const started = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    if (!started.ok) throw new Error("trial did not start");
    const before = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: started.trial.id } });

    const other = await plan("trial-other", { locations: null, staff: null });
    await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: other.id,
        status: "pending_payment",
        amount: 9900,
        currency: "GHS",
        providerReference: `PENDING-TRIAL-${Date.now()}`,
      },
    });

    const after = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: started.trial.id } });
    expect(after.status).toBe("active");
    expect(after.expiresAt!.toISOString()).toBe(before.expiresAt!.toISOString());
    expect(after.convertedAt).toBeNull();
    expect(after.planId).toBe(p.id);
    expect((await resolveActorSubscriptionAccess(tenant.id, admin.id)).reason).toBe("trial");
  });

  it("marks the trial converted and suppresses future reminders", async () => {
    const { tenant, admin } = await newBusiness();
    const p = await plan();
    const started = await startWorkspaceTrial({ tenantId: tenant.id, userId: admin.id, planCode: p.code });
    if (!started.ok) throw new Error("trial did not start");
    const reminder = await prisma.workspaceTrialReminder.create({
      data: {
        trialId: started.trial.id,
        event: "trial_3d",
        recipientKey: "tenant",
        channel: "in_app",
        status: "pending",
        scheduledFor: new Date(),
      },
    });

    await prisma.$transaction((tx) =>
      convertWorkspaceTrialTx(tx, {
        tenantId: tenant.id,
        subscriptionId: "synthetic-paid-subscription",
        convertedAt: new Date(),
      })
    );

    const row = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: started.trial.id } });
    expect(row.status).toBe("converted");
    expect(row.convertedAt).not.toBeNull();
    expect(row.convertedSubscriptionId).toBe("synthetic-paid-subscription");
    expect((await prisma.workspaceTrialReminder.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("suppressed");
    // Conversion records history; it does not fabricate a payment row.
    expect(await prisma.manualSubscriptionPayment.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});

describe("privileged additional trial", () => {
  it("is bounded, audited and not a subscription", async () => {
    const { tenant } = await newBusiness();
    const p = await plan("trial-exception");
    const operator = await prisma.platformSuperAdmin.create({
      data: {
        email: `trial-operator-${Date.now()}@test.invalid`,
        fullName: "Trial Operator",
        passwordHash: "not-a-real-hash",
      },
    });
    const now = new Date("2026-12-13T09:00:00.000Z");
    const result = await grantExceptionalWorkspaceTrial({
      tenantId: tenant.id,
      planCode: p.code,
      days: 7,
      reason: "Approved extension for acceptance testing",
      operator: { adminId: operator.id, email: operator.email },
      now,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: result.trialId } });
    expect(row.standardKey).toBeNull();
    expect(row.expiresAt!.getTime() - row.startedAt!.getTime()).toBe(7 * DAY);
    expect(await prisma.zeliSubscription.count({ where: { tenantId: tenant.id } })).toBe(0);
    const audit = await prisma.platformAuditLog.findFirstOrThrow({
      where: { action: "workspace.trial_exception_granted", entityId: row.id },
    });
    expect(audit.actorId).toBe(operator.id);
  });

  it("rejects an out-of-range duration and a closed workspace", async () => {
    const { tenant } = await newBusiness();
    const p = await plan("trial-exception-bounds");
    const operator = await prisma.platformSuperAdmin.create({
      data: {
        email: `trial-operator-bounds-${Date.now()}@test.invalid`,
        fullName: "Trial Operator",
        passwordHash: "not-a-real-hash",
      },
    });
    const base = {
      tenantId: tenant.id, planCode: p.code, reason: "Approved additional trial",
      operator: { adminId: operator.id, email: operator.email },
    };
    expect((await grantExceptionalWorkspaceTrial({ ...base, days: 0 })).ok).toBe(false);
    expect((await grantExceptionalWorkspaceTrial({ ...base, days: 31 })).ok).toBe(false);
    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { status: "SUSPENDED" } });
    expect((await grantExceptionalWorkspaceTrial({ ...base, days: 7 })).ok).toBe(false);
  });
});
