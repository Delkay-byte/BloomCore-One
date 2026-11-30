/**
 * Phase 1 C1/C2/C3 — maker-checker for money operations.
 *
 * These run the real withdrawal action, the real approval action and the real
 * policy engine against an isolated SQLite database. Nothing is stubbed except
 * the request layer (cookies, cache) that the actions receive from Next.js.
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

import { processWithdrawal } from "@/lib/actions/susu-withdrawal.actions";
import { approveFinancialApproval, rejectFinancialApproval } from "@/lib/actions/financial-approval.actions";
import { listFinancialApprovals } from "@/lib/security/dual-control";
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

async function withdrawalToken(accountId: string, amountMinor: number) {
  const result = await grantFor("Test1234!", {
    module: "admin",
    purpose: "susu.withdrawal",
    targetType: "susuAccount",
    targetId: accountId,
    context: { amountMinor: String(amountMinor), currency: "GHS" },
  });
  if (!result.success) throw new Error(result.error ?? "step-up failed");
  return (result.data as { stepUpToken: string }).stepUpToken;
}

async function seedBalance(
  tenantId: string,
  accountId: string,
  cycleId: string,
  amount: number,
  adminId: string
) {
  await prisma.contribution.create({
    data: {
      tenantId,
      accountId,
      cycleId,
      amount,
      collectionDate: new Date(),
      channel: "direct_office",
      recordedById: adminId,
      referenceId: `SEED-${Math.random().toString(16).slice(2)}`,
    },
  });
}

async function policy(tenantId: string, createdById: string, overrides: Partial<PolicyDraft>) {
  const result = await createControlPolicyVersion({
    tenantId,
    operation: "susu.withdrawal",
    scopeType: "tenant",
    requiredApprovals: 1,
    requireStepUp: true,
    allowSingleAdministratorException: false,
    changeReason: "Owner approved the withdrawal control schedule",
    createdById,
    ...overrides,
  });
  if (!result.ok) throw new Error(result.error);
  return result;
}

/** One tenant, a maker, a second administrator, and a funded account. */
async function seed(amount = 1000) {
  const tenant = await createTestTenant({ name: "Maker Checker" });
  const maker = await createTestAdmin({ tenantId: tenant.id });
  const approver = await createTestAdmin({ tenantId: tenant.id });
  const { account, cycle } = await createTestCustomer(maker.id, 10, "MC1");
  await seedBalance(tenant.id, account.id, cycle.id, amount, maker.id);
  return { tenant, maker, approver, account, cycle };
}

describe("withdrawal maker-checker", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  it("requires an independent approval when the tenant has no policy rows at all", async () => {
    const { tenant, maker, account } = await seed();
    await setAdminSession(maker);

    const result = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    // No owner-authored threshold exists, but separation of duties is not a
    // threshold: the money is held until a second administrator approves it.
    expect(result.success).toBe(false);
    expect(result.requiresApproval).toBe(true);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    const approval = await prisma.financialApproval.findFirstOrThrow({ where: { tenantId: tenant.id } });
    expect(approval.status).toBe("pending");
    expect(approval.action).toBe("susu.withdrawal");
    expect(Number(approval.amountMinor)).toBe(2000);
  });

  it("gives the approvals screen the step-up context the operation binds to", async () => {
    const { tenant, maker, account } = await seed();
    await setAdminSession(maker);

    await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    const rows = await listFinancialApprovals(tenant.id);
    expect(rows).toHaveLength(1);
    // The approver's grant is bound to the amount; without this the approvals
    // screen issues a grant for a different operation and cannot post.
    expect(rows[0].stepUpContext).toEqual({ amountMinor: "2000", currency: "GHS" });
  });

  it("binds a correction approval to the revision the approver sees", async () => {
    const { tenant, maker } = await seed();
    const location = await prisma.location.create({
      data: {
        tenantId: tenant.id,
        name: "Context branch",
        code: "CTX-" + Math.random().toString(16).slice(2, 6),
        status: "active",
      },
    });
    const daily = await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: maker.id,
        businessDate: new Date(),
        revisionCount: 3,
      },
    });
    await prisma.financialApproval.create({
      data: {
        tenantId: tenant.id,
        action: "finance.daily_account.correct",
        targetType: "dailyAccount",
        targetId: daily.id,
        reason: "Debts collected figure omitted",
        requestedBy: maker.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const rows = await listFinancialApprovals(tenant.id);
    expect(rows[0].stepUpContext).toEqual({ version: 3 });
  });

  it("holds the withdrawal until a second administrator approves it", async () => {
    const { tenant, maker, account } = await seed();
    await policy(tenant.id, maker.id, { maxAmountPesewa: 100000 });
    await setAdminSession(maker);

    const result = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      notes: "Customer travelling",
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    expect(result.success).toBe(false);
    expect(result.requiresApproval).toBe(true);
    expect(result.approvalId).toBeTruthy();
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);

    const approval = await prisma.financialApproval.findFirstOrThrow({
      where: { tenantId: tenant.id },
    });
    expect(approval.status).toBe("pending");
    expect(approval.action).toBe("susu.withdrawal");
    expect(approval.targetId).toBe(account.id);
    expect(approval.amountMinor).toBe(2000);
    expect(approval.requestedBy).toBe(maker.id);
    expect(approval.payloadHash).toBeTruthy();
    expect(approval.requestKey).toMatch(/^WDR-/);
    expect(approval.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("reuses one approval when the maker retries the same intended withdrawal", async () => {
    const { tenant, maker, account } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const key = "maker-retry-0001";
    const first = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      idempotencyKey: key,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });
    const second = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      idempotencyKey: key,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    expect(first.requiresApproval).toBe(true);
    expect(second.requiresApproval).toBe(true);
    expect(second.approvalId).toBe(first.approvalId);
    expect(await prisma.financialApproval.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("refuses to let the maker approve their own request", async () => {
    const { tenant, maker, account } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const result = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    const applied = await approveFinancialApproval(
      result.approvalId!,
      await withdrawalToken(account.id, 2000)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("different administrator");
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    const approval = await prisma.financialApproval.findFirstOrThrow({
      where: { tenantId: tenant.id },
    });
    expect(approval.status).toBe("pending");
  });

  it("posts exactly once when the second administrator approves", async () => {
    const { tenant, maker, approver, account } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const requested = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      notes: "Approved travel",
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await withdrawalToken(account.id, 2000)
    );

    expect(applied.success).toBe(true);
    const withdrawals = await prisma.withdrawal.findMany({ where: { tenantId: tenant.id } });
    expect(withdrawals).toHaveLength(1);
    expect(Number(withdrawals[0].netAmount)).toBe(20);
    expect(withdrawals[0].approvalId).toBe(requested.approvalId);
    expect(withdrawals[0].payloadFingerprint).toBeTruthy();
    expect(withdrawals[0].authorizedById).toBe(approver.id);

    const consumed = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(consumed.status).toBe("consumed");
    expect(consumed.approvedBy).toBe(approver.id);
    expect(consumed.consumedAt).not.toBeNull();

    // The audit trail names the approval, the approver and the fingerprint.
    const withdrawalAudit = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id, action: "susu.withdrawal_processed" },
    });
    expect(withdrawalAudit).toHaveLength(1);
    const details = JSON.parse(withdrawalAudit[0].details ?? "{}");
    expect(details.approvalId).toBe(requested.approvalId);
    expect(details.approvedBy).toBe(approver.id);

    const replay = await approveFinancialApproval(
      requested.approvalId!,
      await withdrawalToken(account.id, 2000)
    );
    expect(replay.success).toBe(false);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("refuses an approval whose operation changed after the decision", async () => {
    const { tenant, maker, approver, account, cycle } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const requested = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    // The commission basis is part of the fingerprinted payload, so an edit to
    // the cycle changes the operation the approver would post.
    await prisma.susuCycle.update({
      where: { id: cycle.id },
      data: { dailyContribution: 11 },
    });

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await withdrawalToken(account.id, 2000)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("changed after it was approved");
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    const approval = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(approval.status).toBe("pending");
  });

  it("refuses an expired approval", async () => {
    const { tenant, maker, approver, account } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const requested = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });
    await prisma.financialApproval.update({
      where: { id: requested.approvalId! },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await setAdminSession(approver);
    const applied = await approveFinancialApproval(
      requested.approvalId!,
      await withdrawalToken(account.id, 2000)
    );

    expect(applied.success).toBe(false);
    expect(applied.error).toContain("expired");
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("blocks a withdrawal that would exceed the configured daily limit", async () => {
    const { tenant, maker, account } = await seed(5000);
    await policy(tenant.id, maker.id, { dailyCumulativeLimitPesewa: 2500 });
    await setAdminSession(maker);

    const first = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });
    expect(first.requiresApproval).toBe(true);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);

    // Two thousand pesewa is exactly at the cap, so a thirty-cedi request in
    // the same day is refused by the daily limit before anyone is asked.
    const aboveCap = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 30,
      stepUpToken: await withdrawalToken(account.id, 3000),
    });
    expect(aboveCap.success).toBe(false);
    expect(aboveCap.error).toContain("daily limit");
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("records an audited sole-administrator exception when nobody else exists", async () => {
    const tenant = await createTestTenant({ name: "Sole Admin" });
    const sole = await createTestAdmin({ tenantId: tenant.id });
    const { account, cycle } = await createTestCustomer(sole.id, 10, "MC2");
    await seedBalance(tenant.id, account.id, cycle.id, 1000, sole.id);
    await policy(tenant.id, sole.id, { allowSingleAdministratorException: true });
    await setAdminSession(sole);

    const result = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      notes: "Branch closed early",
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    expect(result.success).toBe(true);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(1);
    const exception = await prisma.financialApproval.findFirstOrThrow({
      where: { tenantId: tenant.id },
    });
    expect(exception.exceptionUsed).toBe(true);
    expect(exception.status).toBe("consumed");
    expect(exception.exceptionReason).toContain("Branch closed early");
    expect(exception.approvedBy).toBeNull();

    // The owner must be able to see the exception without opening the audit
    // page. It is one critical notification, written with the posting.
    const notifications = await prisma.tenantNotification.findMany({
      where: { tenantId: tenant.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].severity).toBe("critical");
    expect(notifications[0].title).toContain("exception");
    expect(notifications[0].body).toContain("Branch closed early");
  });

  it("blocks the operation when a second administrator is required but unavailable", async () => {
    const tenant = await createTestTenant({ name: "No Second Admin" });
    const sole = await createTestAdmin({ tenantId: tenant.id });
    const { account, cycle } = await createTestCustomer(sole.id, 10, "MC3");
    await seedBalance(tenant.id, account.id, cycle.id, 1000, sole.id);
    await policy(tenant.id, sole.id, { allowSingleAdministratorException: false });
    await setAdminSession(sole);

    const result = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("second administrator");
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("lets a second administrator reject the request without posting it", async () => {
    const { tenant, maker, approver, account } = await seed();
    await policy(tenant.id, maker.id, {});
    await setAdminSession(maker);

    const requested = await processWithdrawal({
      accountId: account.id,
      requestedAmount: 20,
      stepUpToken: await withdrawalToken(account.id, 2000),
    });

    await setAdminSession(approver);
    const rejected = await rejectFinancialApproval(
      requested.approvalId!,
      "Amount does not match the customer request"
    );

    expect(rejected.success).toBe(true);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    const approval = await prisma.financialApproval.findUniqueOrThrow({
      where: { id: requested.approvalId! },
    });
    expect(approval.status).toBe("rejected");
    expect(approval.reason).toContain("does not match");
  });
});
