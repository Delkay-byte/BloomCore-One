/**
 * Phase 1 C6 — financial reference identities are tenant-scoped.
 *
 * A reference that is unique across every business would leak the existence of
 * another tenant's transaction and would let one tenant's retry collide with
 * another tenant's genuine record. The identity is therefore
 * (tenantId, referenceId): each business has its own namespace, and a repeat
 * inside one business is still refused by the database.
 *
 * Real PostgreSQL, because the guarantee lives in the index.
 */

import { beforeEach, afterAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/lib/prisma-client";
import { openAuditRetentionWindow } from "@/lib/audit-retention";
import { assertDisposablePostgresTarget } from "./pg-safety";

const pgTarget = assertDisposablePostgresTarget(process.env.PG_DATABASE_URL);
const prisma = createPrismaClient(pgTarget.url);

async function resetDatabase() {
  // Truncating the tenants cascades into the append-only audit tables, so this
  // teardown uses the sanctioned retention window.
  await prisma.$transaction(async (tx) => {
    await openAuditRetentionWindow(tx);
    await tx.$executeRawUnsafe(`
      TRUNCATE TABLE "FinancialApproval","FinancialControlPolicy","OfflineTransaction","Contribution","Withdrawal","SusuCycle","SusuAccount","Customer","User","BusinessTenant" CASCADE
    `);
  });
}

let seq = 0;

async function tenantWithAccount(label: string) {
  seq += 1;
  const tenant = await prisma.businessTenant.create({
    data: {
      code: `TS-${label}-${seq}`,
      name: `Tenant ${label}`,
      status: "ACTIVE",
      susuEnabled: true,
      onboardingStatus: "COMPLETED",
    },
  });
  const admin = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `ts-${label}-${seq}@example.com`,
      fullName: `Admin ${label}`,
      role: "admin",
      status: "active",
      passwordHash: "not-used",
      susuEnabled: true,
    },
  });
  const customer = await prisma.customer.create({
    data: {
      tenantId: tenant.id,
      customerId: `TS-C-${label}-${seq}`,
      fullName: `Customer ${label}`,
      status: "active",
    },
  });
  const account = await prisma.susuAccount.create({
    data: {
      tenantId: tenant.id,
      accountId: `TS-S-${label}-${seq}`,
      customerId: customer.id,
      dailyContribution: 10,
      status: "active",
    },
  });
  const cycle = await prisma.susuCycle.create({
    data: {
      tenantId: tenant.id,
      accountId: account.id,
      cycleNumber: 1,
      startDate: new Date("2027-01-01T00:00:00Z"),
      endDate: new Date("2027-01-31T23:59:59Z"),
      dailyContribution: 10,
      status: "active",
    },
  });
  return { tenant, admin, account, cycle };
}

function contributionData(
  owner: Awaited<ReturnType<typeof tenantWithAccount>>,
  referenceId: string
) {
  return {
    tenantId: owner.tenant.id,
    accountId: owner.account.id,
    cycleId: owner.cycle.id,
    amount: 50,
    collectionDate: new Date("2027-01-05T09:00:00Z"),
    channel: "direct_office",
    recordedById: owner.admin.id,
    referenceId,
  };
}

describe("tenant-scoped financial identity", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
    await prisma.$disconnect();
  });

  it("lets two businesses use the same contribution reference", async () => {
    const first = await tenantWithAccount("A");
    const second = await tenantWithAccount("B");
    const reference = "CON-SHARED-0001";

    await prisma.contribution.create({ data: contributionData(first, reference) });
    await prisma.contribution.create({ data: contributionData(second, reference) });

    expect(await prisma.contribution.count({ where: { referenceId: reference } })).toBe(2);
    expect(
      await prisma.contribution.count({
        where: { tenantId: first.tenant.id, referenceId: reference },
      })
    ).toBe(1);
  });

  it("still refuses a repeated contribution reference inside one business", async () => {
    const owner = await tenantWithAccount("C");
    const reference = "CON-REPEAT-0001";

    await prisma.contribution.create({ data: contributionData(owner, reference) });
    await expect(
      prisma.contribution.create({ data: contributionData(owner, reference) })
    ).rejects.toMatchObject({ code: "P2002" });
    expect(
      await prisma.contribution.count({
        where: { tenantId: owner.tenant.id, referenceId: reference },
      })
    ).toBe(1);
  });

  it("lets two businesses use the same withdrawal reference", async () => {
    const first = await tenantWithAccount("D");
    const second = await tenantWithAccount("E");
    const reference = "WDR-SHARED-0001";
    const withdrawal = (owner: Awaited<ReturnType<typeof tenantWithAccount>>) => ({
      tenantId: owner.tenant.id,
      accountId: owner.account.id,
      cycleId: owner.cycle.id,
      requestedAmount: 20,
      commissionAmount: 10,
      netAmount: 10,
      remainingBalance: 0,
      status: "completed",
      authorizedById: owner.admin.id,
      referenceId: reference,
    });

    await prisma.withdrawal.create({ data: withdrawal(first) });
    await prisma.withdrawal.create({ data: withdrawal(second) });
    expect(await prisma.withdrawal.count({ where: { referenceId: reference } })).toBe(2);
    await expect(prisma.withdrawal.create({ data: withdrawal(first) })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("lets two businesses use the same offline idempotency key", async () => {
    const first = await tenantWithAccount("F");
    const second = await tenantWithAccount("G");
    const key = "offline-shared-key-0001";
    const record = (owner: Awaited<ReturnType<typeof tenantWithAccount>>) => ({
      tenantId: owner.tenant.id,
      idempotencyKey: key,
      deviceId: `device-${owner.tenant.id}`,
      userId: owner.admin.id,
      type: "contribution",
      payload: JSON.stringify({ accountId: owner.account.id, amount: 20 }),
      status: "synced",
    });

    await prisma.offlineTransaction.create({ data: record(first) });
    await prisma.offlineTransaction.create({ data: record(second) });
    expect(await prisma.offlineTransaction.count({ where: { idempotencyKey: key } })).toBe(2);
    await expect(prisma.offlineTransaction.create({ data: record(first) })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("keeps each business's approvals separate even for the same request key", async () => {
    const first = await tenantWithAccount("H");
    const second = await tenantWithAccount("I");
    const requestKey = "WDR-shared-request-0001";
    const approval = (owner: Awaited<ReturnType<typeof tenantWithAccount>>) => ({
      tenantId: owner.tenant.id,
      action: "susu.withdrawal",
      targetType: "susuAccount",
      targetId: owner.account.id,
      amountMinor: 2000,
      payloadHash: "hash",
      requestKey,
      reason: "Synthetic request",
      requestedBy: owner.admin.id,
      status: "pending",
      expiresAt: new Date(Date.now() + 3600_000),
    });

    await prisma.financialApproval.create({ data: approval(first) });
    await prisma.financialApproval.create({ data: approval(second) });
    expect(await prisma.financialApproval.count({ where: { requestKey } })).toBe(2);
    expect(
      await prisma.financialApproval.count({
        where: { tenantId: first.tenant.id, requestKey },
      })
    ).toBe(1);
  });
});
