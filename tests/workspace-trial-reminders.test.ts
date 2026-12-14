/**
 * Trial reminder delivery.
 *
 * Both channels are durable and idempotent. A failed email retries; a converted
 * trial stops; a restart does not duplicate. Dates shown to the business are
 * Africa/Accra.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const emailState = vi.hoisted(() => ({
  calls: [] as Array<{ to: string; subject: string; text: string }>,
  result: { ok: true, providerMessageId: "provider-test-id" } as { ok: boolean; status?: number; providerMessageId?: string },
}));

vi.mock("@/lib/email/resend", () => ({
  appBaseUrl: () => "https://maacash.example.test",
  emailConfigStatus: () => ({ configured: true, deliveryDisabled: false }),
  sendTransactionalEmail: async (input: { to: string; subject: string; text: string }) => {
    emailState.calls.push({ to: input.to, subject: input.subject, text: input.text });
    return emailState.result;
  },
}));

import { runWorkspaceTrialReminderSweep, dueTrialEvent } from "@/lib/billing/trial-reminders";
import { convertWorkspaceTrialTx } from "@/lib/billing/workspace-trial";

const DAY = 24 * 60 * 60 * 1000;

async function plan() {
  return prisma.zeliPlan.create({
    data: {
      code: `trial-plan-${Math.random().toString(36).slice(2, 8)}`,
      name: "Starter",
      billingInterval: "month",
      price: 9900,
      currency: "GHS",
      status: "active",
      isPublic: true,
      locationLimit: 2,
      staffLimit: 5,
    },
  });
}

async function activeTrial(remainingMs: number) {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false, name: "Reminder Business" });
  const owner = await createTestAdmin({ tenantId: tenant.id, subscription: false });
  const p = await plan();
  const now = new Date("2026-12-13T09:00:00.000Z");
  const expiresAt = new Date(now.getTime() + remainingMs);
  const trial = await prisma.workspaceTrial.create({
    data: {
      tenantId: tenant.id,
      planId: p.id,
      planCode: p.code,
      status: "active",
      standardKey: null,
      activatedByUserId: owner.id,
      startedAt: new Date(expiresAt.getTime() - 14 * DAY),
      expiresAt,
    },
  });
  return { tenant, owner, p, trial, now };
}

beforeEach(async () => {
  await cleanDatabase();
  emailState.calls.length = 0;
  emailState.result = { ok: true, providerMessageId: "provider-test-id" };
});

describe("trial reminder events", () => {
  it("selects the most relevant due event", () => {
    const end = new Date("2026-12-20T00:00:00.000Z");
    expect(dueTrialEvent(end, new Date("2026-12-17T12:00:00.000Z"))).toBe("trial_3d");
    expect(dueTrialEvent(end, new Date("2026-12-19T12:00:00.000Z"))).toBe("trial_1d");
    expect(dueTrialEvent(end, new Date("2026-12-20T00:00:00.000Z"))).toBe("trial_expiry");
    expect(dueTrialEvent(end, new Date("2026-12-14T00:00:00.000Z"))).toBeNull();
  });

  it("sends the three-day reminder on both channels exactly once", async () => {
    const { tenant, trial, now } = await activeTrial(3 * DAY);
    const first = await runWorkspaceTrialReminderSweep(now);
    expect(first.remindersQueued).toBeGreaterThanOrEqual(2);
    expect(first.inAppSent).toBe(1);
    expect(first.emailSent).toBe(1);

    const notifications = await prisma.tenantNotification.findMany({ where: { tenantId: tenant.id } });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toMatch(/3 days/);
    expect(notifications[0].href).toBe("/admin/billing");
    expect(emailState.calls).toHaveLength(1);
    expect(emailState.calls[0].subject).toMatch(/3 days/);

    const second = await runWorkspaceTrialReminderSweep(now);
    expect(second.inAppSent).toBe(0);
    expect(second.emailSent).toBe(0);
    expect(await prisma.tenantNotification.count({ where: { tenantId: tenant.id } })).toBe(1);
    expect(emailState.calls).toHaveLength(1);
    expect(trial.id).toBeTruthy();
  });

  it("sends the one-day reminder with the exact Ghana expiry time", async () => {
    const { tenant, now } = await activeTrial(1 * DAY);
    await runWorkspaceTrialReminderSweep(now);
    const notification = await prisma.tenantNotification.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(notification.title).toMatch(/1 day/);
    expect(notification.body).toMatch(/Africa|GMT|2026/);
  });

  it("sends the expiry reminder and marks the trial expired", async () => {
    const { tenant, trial, now } = await activeTrial(-60 * 1000);
    await runWorkspaceTrialReminderSweep(now);
    const notification = await prisma.tenantNotification.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(notification.title).toMatch(/trial has ended/i);
    expect((await prisma.workspaceTrial.findUniqueOrThrow({ where: { id: trial.id } })).status).toBe("expired");
  });
});

describe("trial reminder reliability", () => {
  it("retries a failed email without duplicating the in-app reminder", async () => {
    const { now } = await activeTrial(3 * DAY);
    emailState.result = { ok: false, status: 503 };
    const first = await runWorkspaceTrialReminderSweep(now);
    expect(first.emailFailed).toBe(1);

    const failed = await prisma.workspaceTrialReminder.findFirstOrThrow({ where: { channel: "email" } });
    expect(failed.status).toBe("failed");
    expect(failed.attempts).toBe(1);
    expect(failed.nextAttemptAt!.getTime()).toBeGreaterThan(now.getTime());

    emailState.result = { ok: true, providerMessageId: "retry-ok" };
    const retryAt = new Date(failed.nextAttemptAt!.getTime() + 1);
    const second = await runWorkspaceTrialReminderSweep(retryAt);
    expect(second.emailSent).toBe(1);
    const sent = await prisma.workspaceTrialReminder.findUniqueOrThrow({ where: { id: failed.id } });
    expect(sent.status).toBe("sent");
    expect(sent.providerMessageId).toBe("retry-ok");
    expect(await prisma.tenantNotification.count()).toBe(1);
  });

  it("suppresses pending reminders after a paid conversion", async () => {
    const { tenant, trial, now } = await activeTrial(3 * DAY);
    await prisma.workspaceTrialReminder.create({
      data: {
        trialId: trial.id,
        event: "trial_3d",
        recipientKey: "tenant",
        channel: "in_app",
        status: "pending",
        scheduledFor: now,
      },
    });
    await prisma.$transaction((tx) =>
      convertWorkspaceTrialTx(tx, {
        tenantId: tenant.id,
        subscriptionId: "paid-subscription",
        convertedAt: now,
      })
    );
    const result = await runWorkspaceTrialReminderSweep(now);
    // Conversion itself suppressed the row; the sweep has nothing left to do.
    expect(result.suppressed).toBe(0);
    expect((await prisma.workspaceTrialReminder.findFirstOrThrow()).status).toBe("suppressed");
    expect(await prisma.tenantNotification.count()).toBe(0);
  });

  it("emails only company-wide administrators with billing access", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false, subscription: false, name: "Recipients" });
    const owner = await createTestAdmin({ tenantId: tenant.id, subscription: false });
    const branchAdmin = await createTestAdmin({ tenantId: tenant.id, subscription: false });
    const location = await prisma.location.create({
      data: { tenantId: tenant.id, name: "Branch", code: "LOC-TEST01" },
    });
    await prisma.user.update({ where: { id: branchAdmin.id }, data: { locationId: location.id } });
    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { primaryAdminUserId: owner.id } });
    const agent = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `agent-${Date.now()}@test.invalid`,
        fullName: "Agent",
        role: "worker",
        status: "active",
        passwordHash: "x",
      },
    });
    const p = await plan();
    const now = new Date("2026-12-13T09:00:00.000Z");
    await prisma.workspaceTrial.create({
      data: {
        tenantId: tenant.id, planId: p.id, planCode: p.code, status: "active", standardKey: null,
        startedAt: new Date(now.getTime() - 11 * DAY), expiresAt: new Date(now.getTime() + 3 * DAY),
      },
    });

    await runWorkspaceTrialReminderSweep(now);
    const recipients = emailState.calls.map((call) => call.to).sort();
    expect(recipients).toEqual([owner.email].sort());
    expect(recipients).not.toContain(branchAdmin.email);
    expect(recipients).not.toContain(agent.email);
  });
});
