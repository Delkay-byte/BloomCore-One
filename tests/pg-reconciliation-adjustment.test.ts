/**
 * Phase 2 Workstream E — a reconciliation adjustment is a controlled record,
 * not a silent ledger edit. It is proposed, independently approved, then applied
 * exactly once and linked to the correction that owns the actual money movement.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin } from "./pg-setup";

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

import {
  applyReconciliationAdjustment,
  proposeReconciliationAdjustment,
} from "@/lib/actions/susu-reconciliation.actions";
import { approveFinancialApproval } from "@/lib/actions/financial-approval.actions";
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

async function seed() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tenant = await prisma.businessTenant.create({
    data: {
      code: `PG-ADJ-${suffix}`,
      name: "Adjustment Control",
      status: "ACTIVE",
      momoEnabled: true,
      susuEnabled: true,
      onboardingStatus: "COMPLETED",
    },
  });
  const makerBase = await createTestAdmin();
  const approverBase = await createTestAdmin();
  const maker = await prisma.user.update({
    where: { id: makerBase.id },
    data: { tenantId: tenant.id, momoEnabled: true, susuEnabled: true },
  });
  const approver = await prisma.user.update({
    where: { id: approverBase.id },
    data: { tenantId: tenant.id, momoEnabled: true, susuEnabled: true },
  });
  const plan = await prisma.zeliPlan.upsert({
    where: { code: "test-growth" },
    update: {},
    create: {
      code: "test-growth",
      name: "Test Growth",
      billingInterval: "month",
      price: 150,
      currency: "GHS",
      status: "active",
      isPublic: true,
    },
  });
  await prisma.zeliSubscription.create({
    data: {
      tenantId: tenant.id,
      planId: plan.id,
      status: "active",
      provider: "paystack",
      providerReference: `PG-ADJ-SUB-${suffix}`,
      amount: 150,
      currency: "GHS",
      billingTerm: "monthly",
      standardAmount: 150,
      periodStart: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      periodEnd: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
    },
  });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, code: "ADJ-01", name: "Adjustment Branch", status: "active" },
  });
  const collectorUser = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `pg-adj-collector-${suffix}@test.local`,
      fullName: "Adjustment Collector",
      role: "worker",
      status: "active",
      passwordHash: "not-used",
      passwordPolicyVersion: 1,
    },
  });
  const collector = await prisma.collector.create({
    data: { tenantId: tenant.id, branchId: location.id, userId: collectorUser.id },
  });
  const remittance = await prisma.collectorRemittance.create({
    data: {
      tenantId: tenant.id,
      branchId: location.id,
      collectorId: collector.id,
      expectedAmount: 100,
      remittedAmount: 80,
      variance: 20,
      status: "submitted",
      recordedById: maker.id,
      referenceId: `PG-REM-ADJ-${suffix}`,
    },
  });
  const session = await prisma.susuReconciliation.create({
    data: {
      tenantId: tenant.id,
      branchId: location.id,
      type: "branch_close",
      status: "open",
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-01T00:00:00.000Z"),
      openedById: maker.id,
    },
  });
  return { tenant, maker, approver, location, session, remittance };
}

async function propose(seedData: Awaited<ReturnType<typeof seed>>) {
  await setAdminSession(seedData.maker);
  return proposeReconciliationAdjustment({
    sessionId: seedData.session.id,
    adjustmentType: "remittance_reversal",
    referenceType: "CollectorRemittance",
    referenceId: seedData.remittance.id,
    declaredAmount: 100,
    correctedAmount: 80,
    reason: "Cash counted short at the branch close",
    evidenceRef: "EVID-ADJ-1",
  });
}

async function tokenFor(seedData: Awaited<ReturnType<typeof seed>>, adjustmentId: string) {
  const token = await grantFor("Test1234!", {
    module: "admin",
    purpose: "finance.reconciliation.adjust",
    targetType: "reconciliationAdjustment",
    targetId: adjustmentId,
    context: { amountMinor: "2000" },
  });
  if (!token.success) throw new Error(token.error ?? "step-up failed");
  return (token.data as { stepUpToken: string }).stepUpToken;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("reconciliation adjustment control on PostgreSQL", () => {
  it("records the discrepancy and waits for a different administrator", async () => {
    const seedData = await seed();
    const proposed = await propose(seedData);
    expect(proposed.success, proposed.error).toBe(true);
    expect(proposed.requiresApproval).toBe(true);
    expect(proposed.approvalId).toBeTruthy();
    expect(proposed.data?.status).toBe("pending_approval");
    expect(await prisma.contribution.count()).toBe(0);
    expect(await prisma.withdrawal.count()).toBe(0);
  });

  it("applies the recorded snapshot once and links the source correction", async () => {
    const seedData = await seed();
    const proposed = await propose(seedData);
    const adjustmentId = proposed.data!.id;
    await setAdminSession(seedData.approver);
    const token = await tokenFor(seedData, adjustmentId);
    const applied = await approveFinancialApproval(proposed.approvalId!, token);
    expect(applied.success, applied.error).toBe(true);
    const row = await prisma.reconciliationAdjustment.findUniqueOrThrow({
      where: { id: adjustmentId },
    });
    expect(row.status).toBe("applied");
    expect(row.branchId).toBe(seedData.location.id);
    expect(row.financialReferenceType).toBe("CollectorRemittance");
    expect(row.financialReferenceId).toBe(seedData.remittance.id);
    expect(row.appliedById).toBe(seedData.approver.id);
    expect(await prisma.contribution.count()).toBe(0);
    expect(await prisma.withdrawal.count()).toBe(0);

    const replay = await approveFinancialApproval(proposed.approvalId!, token);
    expect(replay.success).toBe(false);
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: seedData.tenant.id, action: "susu.reconciliation_adjustment_applied" },
    });
    expect(audit?.branchId).toBe(seedData.location.id);
  });

  it("refuses self-approval and keeps the adjustment unapplied", async () => {
    const seedData = await seed();
    const proposed = await propose(seedData);
    const token = await tokenFor(seedData, proposed.data!.id);
    const denied = await approveFinancialApproval(proposed.approvalId!, token);
    expect(denied.success).toBe(false);
    expect(denied.error).toMatch(/different administrator/i);
    const row = await prisma.reconciliationAdjustment.findUniqueOrThrow({
      where: { id: proposed.data!.id },
    });
    expect(row.status).toBe("pending_approval");
  });

  it("refuses a direct apply without an approval", async () => {
    const seedData = await seed();
    const proposed = await propose(seedData);
    await setAdminSession(seedData.approver);
    const direct = await applyReconciliationAdjustment({
      adjustmentId: proposed.data!.id,
    });
    expect(direct.success).toBe(false);
    expect(direct.requiresApproval).toBe(true);
    expect(direct.approvalId).toBe(proposed.approvalId);
  });
});