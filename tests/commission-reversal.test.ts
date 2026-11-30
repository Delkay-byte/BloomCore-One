/**
 * Phase 2 Workstream A — commission reversal through the unified control.
 *
 * The original commission is never edited. A different administrator approves
 * the recorded payload, then the dispatcher applies it once and the audit keeps
 * the branch that owned the commission.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import {
  prisma,
  cleanDatabase,
  createTestAdmin,
  createTestCustomer,
  createTestTenant,
} from "./setup";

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

import { listCommissionsForReversal, reverseCommission } from "@/lib/actions/commission-reversal.actions";
import { approveFinancialApproval } from "@/lib/actions/financial-approval.actions";
import { createControlPolicyVersion } from "@/lib/finance/control-policy";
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
  const tenant = await createTestTenant({ name: "Commission Reversal", susu: true, momo: true });
  const maker = await createTestAdmin({ tenantId: tenant.id });
  const approver = await createTestAdmin({ tenantId: tenant.id });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, code: "COM-01", name: "Commission Branch", status: "active" },
  });
  const { customer, account } = await createTestCustomer(maker.id, 10, "COM-REV");
  await prisma.susuAccount.update({
    where: { id: account.id },
    data: { branchId: location.id },
  });
  const cycle = await prisma.susuCycle.findFirstOrThrow({
    where: { accountId: account.id, status: "active" },
  });
  await prisma.susuCycle.update({
    where: { id: cycle.id },
    data: { commissionCharged: true },
  });
  const commission = await prisma.commission.create({
    data: {
      tenantId: tenant.id,
      accountId: account.id,
      cycleId: cycle.id,
      branchId: location.id,
      amount: 10,
      basis: "one_day_contribution",
      triggeredBy: "first_withdrawal",
      recordedById: maker.id,
    },
  });
  await createControlPolicyVersion({
    tenantId: tenant.id,
    operation: "susu.commission.reverse",
    scopeType: "tenant",
    requiredApprovals: 1,
    requireStepUp: true,
    allowSingleAdministratorException: false,
    changeReason: "Owner requires a second administrator for commission reversals",
    createdById: maker.id,
  });
  return { tenant, maker, approver, location, customer, account, cycle, commission };
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("commission reversal control", () => {
  it("requires an independent approver even with no owner policy row", async () => {
    const seedData = await seed();
    await prisma.financialControlPolicy.deleteMany({
      where: {
        tenantId: seedData.tenant.id,
        operation: "susu.commission.reverse",
      },
    });
    await setAdminSession(seedData.maker);
    const result = await reverseCommission({
      commissionId: seedData.commission.id,
      reason: "Commission charged on a reversed withdrawal",
    });
    expect(result.success).toBe(false);
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalId).toBeTruthy();
    const commission = await prisma.commission.findUniqueOrThrow({
      where: { id: seedData.commission.id },
    });
    expect(commission.reversedAt).toBeNull();
  });

  it("lists only un-reversed commissions in the authenticated tenant", async () => {
    const seedData = await seed();
    await prisma.commission.create({
      data: {
        tenantId: seedData.tenant.id,
        accountId: seedData.account.id,
        cycleId: seedData.cycle.id,
        branchId: seedData.location.id,
        amount: -10,
        basis: "reversal",
        triggeredBy: "commission_reversal",
        recordedById: seedData.maker.id,
        reversalOfId: seedData.commission.id,
      },
    });
    const otherTenant = await createTestTenant({ name: "Other Commission", susu: true });
    await prisma.commission.create({
      data: {
        tenantId: otherTenant.id,
        accountId: seedData.account.id,
        cycleId: seedData.cycle.id,
        branchId: seedData.location.id,
        amount: 99,
        basis: "one_day_contribution",
        triggeredBy: "first_withdrawal",
        recordedById: seedData.maker.id,
      },
    });
    await setAdminSession(seedData.maker);
    const rows = await listCommissionsForReversal();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(seedData.commission.id);
    expect(rows[0].branchId).toBe(seedData.location.id);
  });

  it("queues the reversal for a different administrator instead of posting", async () => {
    const seedData = await seed();
    await setAdminSession(seedData.maker);
    const result = await reverseCommission({
      commissionId: seedData.commission.id,
      reason: "Commission was charged twice for this cycle",
    });
    expect(result.success).toBe(false);
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalId).toBeTruthy();
    expect(await prisma.commission.count({ where: { tenantId: seedData.tenant.id } })).toBe(1);
    const row = await prisma.commission.findUniqueOrThrow({ where: { id: seedData.commission.id } });
    expect(row.reversedAt).toBeNull();
  });

  it("applies once when a different administrator approves the recorded payload", async () => {
    const seedData = await seed();
    await setAdminSession(seedData.maker);
    const pending = await reverseCommission({
      commissionId: seedData.commission.id,
      reason: "Commission was charged twice for this cycle",
    });
    expect(pending.requiresApproval).toBe(true);

    await setAdminSession(seedData.approver);
    const token = await grantFor("Test1234!", {
      module: "admin",
      purpose: "susu.commission.reverse",
      targetType: "commission",
      targetId: seedData.commission.id,
      context: { amountMinor: "1000" },
    });
    expect(token.success, token.error).toBe(true);
    const stepUpToken = (token.data as { stepUpToken: string }).stepUpToken;

    const applied = await approveFinancialApproval(pending.approvalId!, stepUpToken);
    expect(applied.success, applied.error).toBe(true);
    expect(applied.executed).toBe(true);

    const original = await prisma.commission.findUniqueOrThrow({
      where: { id: seedData.commission.id },
    });
    expect(original.reversedAt).not.toBeNull();
    const all = await prisma.commission.findMany({ where: { tenantId: seedData.tenant.id } });
    expect(all).toHaveLength(2);
    expect(all.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(0);
    const reversal = all.find((row) => row.reversalOfId === seedData.commission.id);
    expect(reversal?.branchId).toBe(seedData.location.id);
    const record = await prisma.commissionReversal.findFirst({
      where: { tenantId: seedData.tenant.id, commissionId: seedData.commission.id },
    });
    expect(record?.status).toBe("consumed");
    expect(record?.approvalId).toBe(pending.approvalId);
    // Maker and approver stay distinct on the reversal record: the approver
    // must not be recorded as the person who requested the reversal.
    expect(record?.requestedById).toBe(seedData.maker.id);
    expect(record?.approvedById).toBe(seedData.approver.id);

    const replay = await approveFinancialApproval(pending.approvalId!, stepUpToken);
    expect(replay.success).toBe(false);
    expect(await prisma.commission.count({ where: { tenantId: seedData.tenant.id } })).toBe(2);
  });

  it("keeps the audit entry attributable to the branch and policy version", async () => {
    const seedData = await seed();
    await setAdminSession(seedData.maker);
    const pending = await reverseCommission({
      commissionId: seedData.commission.id,
      reason: "Commission was charged twice for this cycle",
    });
    await setAdminSession(seedData.approver);
    const token = await grantFor("Test1234!", {
      module: "admin",
      purpose: "susu.commission.reverse",
      targetType: "commission",
      targetId: seedData.commission.id,
      context: { amountMinor: "1000" },
    });
    await approveFinancialApproval(
      pending.approvalId!,
      (token.data as { stepUpToken: string }).stepUpToken
    );
    const audit = await prisma.auditLog.findFirst({
      where: { tenantId: seedData.tenant.id, action: "susu.commission_reversed" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.branchId).toBe(seedData.location.id);
    const details = JSON.parse(String(audit?.details ?? "{}")) as Record<string, unknown>;
    expect(details?.approvalId).toBe(pending.approvalId);
    expect(String(details?.payloadHash ?? "")).toHaveLength(64);
    expect(details?.policyVersionIds).toBeTruthy();
  });

  it("refuses a reversal requested by the same administrator who recorded it", async () => {
    const seedData = await seed();
    await setAdminSession(seedData.maker);
    const pending = await reverseCommission({
      commissionId: seedData.commission.id,
      reason: "Commission was charged twice for this cycle",
    });
    const token = await grantFor("Test1234!", {
      module: "admin",
      purpose: "susu.commission.reverse",
      targetType: "commission",
      targetId: seedData.commission.id,
      context: { amountMinor: "1000" },
    });
    const denied = await approveFinancialApproval(
      pending.approvalId!,
      (token.data as { stepUpToken: string }).stepUpToken
    );
    expect(denied.success).toBe(false);
    expect(denied.error).toMatch(/different administrator/i);
    expect(await prisma.commission.count({ where: { tenantId: seedData.tenant.id } })).toBe(1);
  });
});