/**
 * Phase 1 C2 — maker-checker for daily-account corrections.
 *
 * A correction rewrites the day's cash and float figures, so one person must
 * not be able to change them alone once a policy asks for review. These tests
 * drive the real action, the real approval action and the real policy engine.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({
  mockCookieStore: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookieStore.has(name)
        ? { name, value: mockCookieStore.get(name)! }
        : undefined,
    set: (name: string, value: string) => mockCookieStore.set(name, value),
    delete: (name: string) => mockCookieStore.delete(name),
  }),
  headers: async () => new Headers(),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { correctDailyAccount } from "@/lib/actions/daily-account.actions";
import { approveFinancialApproval } from "@/lib/actions/financial-approval.actions";
import { createControlPolicyVersion, type PolicyDraft } from "@/lib/finance/control-policy";
import { verifyPasswordAction as grantFor } from "@/lib/actions/auth.actions";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function setAdminSession(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-admin-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "Admin",
      role: "admin",
      modules: ["susu", "momo"],
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

async function correctionToken(accountId: string, version: number) {
  const result = await grantFor("Test1234!", {
    module: "admin",
    purpose: "finance.daily_account.correct",
    targetType: "dailyAccount",
    targetId: accountId,
    context: { version },
  });
  if (!result.success) throw new Error(result.error ?? "step-up failed");
  return (result.data as { stepUpToken: string }).stepUpToken;
}

function dailyForm(values: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

/** Figures that change closing cash and float, with a written reason. */
function correctionForm(closingCash = "125", closingMomoFloat = "330") {
  return dailyForm({
    openingMomoFloat: "100",
    openingCash: "50",
    debtsCollected: "250",
    commission: "5",
    closingMomoFloat,
    closingCash,
    expenses: JSON.stringify([{ description: "Transport", amount: 5 }]),
  });
}

async function policy(tenantId: string, createdById: string, overrides: Partial<PolicyDraft> = {}) {
  const result = await createControlPolicyVersion({
    tenantId,
    operation: "finance.daily_account.correct",
    scopeType: "tenant",
    requiredApprovals: 1,
    requireStepUp: true,
    allowSingleAdministratorException: false,
    changeReason: "Owner approved review for daily account corrections",
    createdById,
    ...overrides,
  });
  if (!result.ok) throw new Error(result.error);
  return result;
}

async function seed() {
  const tenant = await createTestTenant({ name: "Correction Review" });
  const maker = await createTestAdmin({ tenantId: tenant.id });
  const approver = await createTestAdmin({ tenantId: tenant.id });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, code: "CR-01", name: "Correction Branch", status: "active" },
  });
  const worker = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: "correction-worker@test.local",
      fullName: "Correction Worker",
      role: "worker",
      status: "active",
      passwordHash: "not-used",
      locationId: location.id,
    },
  });
  const account = await prisma.dailyAccount.create({
    data: {
      tenantId: tenant.id,
      locationId: location.id,
      workerId: worker.id,
      businessDate: new Date("2026-12-01T00:00:00.000Z"),
      openingMomoFloat: 100,
      openingCash: 50,
      closingMomoFloat: 280,
      closingCash: 125,
      totalExpenses: 0,
      status: "submitted",
      submittedAt: new Date(),
    },
  });
  return { tenant, maker, approver, location, account };
}

describe("daily account correction maker-checker", () => {
  beforeEach(async () => {
    await cleanDatabase();
    mockCookieStore.clear();
  });

  it("keeps today's behaviour when no policy is configured", async () => {
    const { tenant, maker, account } = await seed();
    await setAdminSession(maker);

    const result = await correctDailyAccount(
      account.id,
      correctionForm(),
      "Debts collected figure omitted from the original submission",
      await correctionToken(account.id, 0)
    );

    expect(result.success).toBe(true);
    expect(await prisma.financialApproval.count({ where: { tenantId: tenant.id } })).toBe(0);
    const updated = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(updated.revisionCount).toBe(1);
  });

  it("holds the correction until a second administrator approves it", async () => {
    const { tenant, maker, location, account } = await seed();
    await policy(tenant.id, maker.id);
    await setAdminSession(maker);

    const result = await correctDailyAccount(
      account.id,
      correctionForm("1125", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 0)
    );

    expect(result.success).toBe(false);
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalId).toBeTruthy();

    const untouched = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(untouched.revisionCount).toBe(0);
    expect(Number(untouched.closingCash)).toBe(125);
    expect(await prisma.dailyAccountRevision.count()).toBe(0);

    const approval = await prisma.financialApproval.findFirstOrThrow({
      where: { tenantId: tenant.id },
    });
    expect(approval.status).toBe("pending");
    expect(approval.action).toBe("finance.daily_account.correct");
    expect(approval.scopeBranchId).toBe(location.id);
    expect(approval.payloadHash).toBeTruthy();
    const snapshot = JSON.parse(approval.payloadSnapshot ?? "{}");
    expect(snapshot.accountId).toBe(account.id);
    expect(snapshot.figures.closingCash).toBe(1125);
    expect(snapshot.reason).toContain("understated");
  });

  it("refuses the maker's own approval", async () => {
    const { tenant, maker, account } = await seed();
    await policy(tenant.id, maker.id);
    await setAdminSession(maker);

    const requested = await correctDailyAccount(
      account.id,
      correctionForm("1125", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 0)
    );

    await setAdminSession(maker);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await correctionToken(account.id, 0)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("different administrator");
    const approval = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(approval.status).toBe("pending");
    expect(approval.approvedBy).toBeNull();
  });

  it("applies the approved correction exactly once", async () => {
    const { tenant, maker, approver, location, account } = await seed();
    await policy(tenant.id, maker.id);
    await setAdminSession(maker);

    const requested = await correctDailyAccount(
      account.id,
      correctionForm("1125", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 0)
    );

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await correctionToken(account.id, 0)
    );
    expect(applied.success).toBe(true);
    expect(applied.executed).toBe(true);

    const updated = await prisma.dailyAccount.findUniqueOrThrow({
      where: { id: account.id },
      include: { revisions: true },
    });
    expect(Number(updated.closingCash)).toBe(1125);
    expect(Number(updated.closingMomoFloat)).toBe(330);
    expect(updated.revisionCount).toBe(1);
    expect(updated.revisions).toHaveLength(1);
    expect(updated.correctedById).toBe(approver.id);

    const approval = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(approval.status).toBe("consumed");
    expect(approval.approvedBy).toBe(approver.id);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { tenantId: tenant.id, action: "daily_account.corrected" },
    });
    expect(audit.branchId).toBe(location.id);
    const details = JSON.parse(audit.details ?? "{}");
    expect(details.approvalId).toBe(requested.approvalId);
    expect(details.approvedBy).toBe(approver.id);

    const replay = await approveFinancialApproval(
      requested.approvalId!,
      await correctionToken(account.id, 1)
    );
    expect(replay.success).toBe(false);
    expect(await prisma.dailyAccountRevision.count()).toBe(1);
  });

  it("refuses the approval when the account moved on after the decision", async () => {
    const { tenant, maker, approver, account } = await seed();
    await policy(tenant.id, maker.id);
    await setAdminSession(maker);

    const requested = await correctDailyAccount(
      account.id,
      correctionForm("1125", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 0)
    );

    // Another administrator recorded a correction in between, so the approved
    // figures are no longer based on the revision the approver was shown.
    await prisma.dailyAccount.update({
      where: { id: account.id },
      data: { revisionCount: 1, correctedById: approver.id },
    });

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await correctionToken(account.id, 1)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("changed after it was approved");
    const approval = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(approval.status).toBe("pending");
    expect(await prisma.dailyAccountRevision.count()).toBe(0);
  });

  it("refuses an expired approval", async () => {
    const { tenant, maker, approver, account } = await seed();
    await policy(tenant.id, maker.id);
    await setAdminSession(maker);

    const requested = await correctDailyAccount(
      account.id,
      correctionForm("1125", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 0)
    );
    await prisma.financialApproval.update({
      where: { id: requested.approvalId! },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await correctionToken(account.id, 0)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("expired");
    expect(await prisma.dailyAccountRevision.count()).toBe(0);
  });

  it("only asks for review when the correction changes enough money", async () => {
    const { tenant, maker, account } = await seed();
    // 100 GH₵ (10 000 pesewa) of combined cash/float movement.
    await policy(tenant.id, maker.id, { minAmountPesewa: 10_000, requiredApprovals: 1 });
    await setAdminSession(maker);

    const small = await correctDailyAccount(
      account.id,
      correctionForm("135", "330"),
      "Small float correction after a minor data entry slip",
      await correctionToken(account.id, 0)
    );
    expect(small.success).toBe(true);
    expect(await prisma.financialApproval.count({ where: { tenantId: tenant.id } })).toBe(0);

    const large = await correctDailyAccount(
      account.id,
      correctionForm("1135", "330"),
      "Closing cash was understated by one thousand cedis",
      await correctionToken(account.id, 1)
    );
    expect(large.success).toBe(false);
    expect(large.requiresApproval).toBe(true);
    expect(await prisma.financialApproval.count({ where: { tenantId: tenant.id } })).toBe(1);
  });
});
