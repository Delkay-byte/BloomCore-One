/**
 * Deterministic Playwright fixtures: two synthetic tenants, one entitled and
 * one not, plus a platform operator. Credentials are test-only and are never
 * used outside tests/e2e.db.
 */
import { createPrismaClient } from "../src/lib/prisma-client";
import bcrypt from "bcryptjs";

const prisma = createPrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash("E2ePass123!", 10);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const previousMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 12));
  const day = (offset: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.max(1, now.getUTCDate() - offset), 10));
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), Math.max(1, now.getUTCDate() - 1)));

  const tenantA = await prisma.businessTenant.create({
    data: {
      id: "e2e-tenant-a",
      code: "E2E-A",
      name: "E2E Bloom Business A",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  const tenantB = await prisma.businessTenant.create({
    data: {
      id: "e2e-tenant-b",
      code: "E2E-B",
      name: "E2E Bloom Business B",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: true,
    },
  });

  const tenantC = await prisma.businessTenant.create({
    data: {
      id: "e2e-tenant-c",
      code: "E2E-C",
      name: "E2E Bloom Business C",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      // A MoMo-only tenant. Draft persistence must not assume the Susu module.
      momoEnabled: true,
      susuEnabled: false,
    },
  });

  // Under the global subscription policy every seeded tenant represents a
  // paying business: each gets a confirmed, far-from-expiring package so the
  // authenticated suites exercise the product, not the billing gate. Tests
  // that specifically exercise unpaid behaviour create their own blocked
  // tenants and assert the redirect to Billing & Plan.
  const plan = await prisma.zeliPlan.create({
    data: {
      code: "e2e-growth",
      name: "E2E Growth",
      billingInterval: "month",
      price: 150,
      currency: "GHS",
      status: "active",
      isPublic: true,
    },
  });
  for (const tenant of [tenantA, tenantB, tenantC]) {
    await prisma.zeliSubscription.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        status: "active",
        provider: "paystack",
        providerReference: `E2E-SUB-${tenant.code}`,
        amount: 150,
        currency: "GHS",
        billingTerm: "monthly",
        standardAmount: 150,
        periodStart: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        periodEnd: new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000),
      },
    });
  }

  const adminA = await prisma.user.create({
    data: {
      id: "e2e-user-a",
      tenantId: tenantA.id,
      email: "e2e-admin-a@test.local",
      fullName: "E2E Admin A",
      role: "admin",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  // A second administrator in tenant A: since Phase 1 a withdrawal or a
  // daily-account correction needs either an independent approver or an
  // owner-authored sole-administrator exception. The E2E tenant proves the
  // independent-approval path.
  await prisma.user.create({
    data: {
      id: "e2e-user-a2",
      tenantId: tenantA.id,
      email: "e2e-admin-a2@test.local",
      fullName: "E2E Admin A2",
      role: "admin",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  await prisma.user.create({
    data: {
      id: "e2e-user-b",
      tenantId: tenantB.id,
      email: "e2e-admin-b@test.local",
      fullName: "E2E Admin B",
      role: "admin",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  await prisma.user.create({
    data: {
      id: "e2e-user-c",
      tenantId: tenantC.id,
      email: "e2e-admin-c@test.local",
      fullName: "E2E Admin C",
      role: "admin",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: false,
    },
  });
  await prisma.businessTenant.update({
    where: { id: tenantA.id },
    data: { primaryAdminUserId: adminA.id },
  });

  const locationA = await prisma.location.create({
    data: {
      id: "e2e-location-a",
      tenantId: tenantA.id,
      code: "E2E-LOC",
      name: "E2E Accra Branch",
      status: "active",
    },
  });
  await prisma.user.update({
    where: { id: adminA.id },
    data: { locationId: locationA.id },
  });

  const workerUser = await prisma.user.create({
    data: {
      id: "e2e-worker-user",
      tenantId: tenantA.id,
      email: "e2e-worker@test.local",
      fullName: "E2E MoMo Agent",
      role: "worker",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: false,
      locationId: locationA.id,
    },
  });

  const dualRoleUser = await prisma.user.create({
    data: {
      id: "e2e-dual-role-user",
      tenantId: tenantA.id,
      email: "e2e-dual@test.local",
      fullName: "E2E Dual Role",
      role: "worker",
      status: "active",
      passwordHash,
      momoEnabled: true,
      susuEnabled: true,
      locationId: locationA.id,
    },
  });

  const customerA = await prisma.customer.create({
    data: {
      id: "e2e-customer-a",
      tenantId: tenantA.id,
      customerId: "E2E-C-001",
      fullName: "E2E Customer A",
      phone: "+233200000901",
      email: "e2e-customer@test.local",
      status: "active",
      registeredAt: day(2),
      portalEnabled: true,
      portalPasswordHash: passwordHash,
    },
  });
  const accountA = await prisma.susuAccount.create({
    data: {
      id: "e2e-account-a",
      tenantId: tenantA.id,
      accountId: "E2E-S-001",
      customerId: customerA.id,
      dailyContribution: 10,
      status: "active",
    },
  });
  const cycleA = await prisma.susuCycle.create({
    data: {
      id: "e2e-cycle-a",
      tenantId: tenantA.id,
      accountId: accountA.id,
      cycleNumber: 1,
      startDate: monthStart,
      endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)),
      dailyContribution: 10,
      status: "active",
    },
  });

  await prisma.contribution.createMany({
    data: [
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        amount: 350,
        collectionDate: day(1),
        channel: "direct_office",
        recordedById: adminA.id,
        referenceId: "E2E-CON-1",
      },
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        amount: 150,
        collectionDate: day(0),
        channel: "direct_office",
        recordedById: adminA.id,
        referenceId: "E2E-CON-2",
      },
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        amount: 275,
        collectionDate: previousMonth,
        channel: "direct_office",
        recordedById: adminA.id,
        referenceId: "E2E-CON-PREV",
      },
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        amount: 9999,
        collectionDate: day(3),
        channel: "direct_office",
        recordedById: adminA.id,
        referenceId: "E2E-CON-REVERSED",
        reversedAt: day(2),
      },
    ],
  });

  await prisma.withdrawal.createMany({
    data: [
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        requestedAmount: 80,
        commissionAmount: 10,
        netAmount: 80,
        remainingBalance: 100,
        status: "completed",
        authorizedById: adminA.id,
        referenceId: "E2E-WDR-1",
        createdAt: day(1),
      },
      {
        tenantId: tenantA.id,
        accountId: accountA.id,
        cycleId: cycleA.id,
        requestedAmount: 40,
        commissionAmount: 0,
        netAmount: 40,
        remainingBalance: 60,
        status: "pending",
        authorizedById: adminA.id,
        referenceId: "E2E-WDR-PENDING",
        createdAt: day(0),
      },
    ],
  });

  const collectorUser = await prisma.user.create({
    data: {
      id: "e2e-collector-user",
      tenantId: tenantA.id,
      email: "e2e-collector@test.local",
      fullName: "E2E Collector",
      role: "collector",
      status: "active",
      passwordHash,
      susuEnabled: true,
      locationId: locationA.id,
    },
  });
  const collector = await prisma.collector.create({
    data: {
      id: "e2e-collector",
      tenantId: tenantA.id,
      userId: collectorUser.id,
      // The tenant has one branch. Without this, contribution recording refuses
      // the collection and asks for a branch the collector cannot choose.
      branchId: locationA.id,
      status: "active",
    },
  });
  await prisma.collector.create({
    data: {
      id: "e2e-dual-collector",
      tenantId: tenantA.id,
      userId: dualRoleUser.id,
      branchId: locationA.id,
      status: "active",
    },
  });
  await prisma.collectorCustomerAssignment.create({
    data: {
      id: "e2e-assignment-1",
      tenantId: tenantA.id,
      collectorId: collector.id,
      customerId: customerA.id,
      accountId: accountA.id,
      active: true,
    },
  });

  // A second assigned customer with a fresh 31-day cycle and no contribution
  // recorded today. The collector workflow test can record a real collection
  // for this customer without colliding with the statement fixtures above.
  const customerB = await prisma.customer.create({
    data: {
      id: "e2e-customer-b",
      tenantId: tenantA.id,
      customerId: "E2E-C-002",
      fullName: "E2E Customer B",
      phone: "+233200000902",
      email: "e2e-customer-b@test.local",
      status: "active",
      registeredAt: day(5),
      portalEnabled: true,
      portalPasswordHash: passwordHash,
    },
  });
  const accountB = await prisma.susuAccount.create({
    data: {
      id: "e2e-account-b",
      tenantId: tenantA.id,
      accountId: "E2E-S-002",
      customerId: customerB.id,
      dailyContribution: 20,
      status: "active",
    },
  });
  await prisma.susuCycle.create({
    data: {
      id: "e2e-cycle-b",
      tenantId: tenantA.id,
      accountId: accountB.id,
      cycleNumber: 1,
      startDate: monthStart,
      endDate: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)),
      dailyContribution: 20,
      status: "active",
    },
  });
  await prisma.collectorCustomerAssignment.create({
    data: {
      id: "e2e-assignment-2",
      tenantId: tenantA.id,
      collectorId: collector.id,
      customerId: customerB.id,
      accountId: accountB.id,
      active: true,
    },
  });
  await prisma.collectorRemittance.create({
    data: {
      tenantId: tenantA.id,
      branchId: locationA.id,
      collectorId: collector.id,
      expectedAmount: 500,
      remittedAmount: 470,
      variance: 30,
      status: "discrepancy",
      recordedById: adminA.id,
      referenceId: "E2E-REM-1",
      createdAt: day(0),
      notes: "Short by GH₵30 pending review",
    },
  });

  await prisma.dailyAccount.create({
    data: {
      id: "e2e-daily-a",
      tenantId: tenantA.id,
      locationId: locationA.id,
      workerId: workerUser.id,
      businessDate: yesterday,
      openingMomoFloat: 100,
      openingCash: 50,
      totalCashIn: 200,
      totalCashOut: 20,
      totalCashReceived: 80,
      totalCashPaid: 10,
      commission: 5,
      otherIncome: 0,
      closingMomoFloat: 280,
      closingCash: 125,
      totalExpenses: 5,
      status: "submitted",
      submittedAt: new Date(),
      expenses: {
        create: [{ tenantId: tenantA.id, description: "Transport", amount: 5 }],
      },
    },
  });

  // Two recorded MTN movements on a fixed past day, so the provider-statement
  // reconciliation screens can be exercised against real internal records: one
  // that a statement line should match and one that should stay unmatched.
  const statementDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 3));
  const statementAt = (minutes: number) =>
    new Date(statementDay.getTime() + 9 * 3_600_000 + minutes * 60_000);
  await prisma.momoTransaction.createMany({
    data: [
      {
        id: "e2e-momo-in",
        tenantId: tenantA.id,
        locationId: locationA.id,
        workerId: workerUser.id,
        type: "cash_in",
        network: "mtn",
        direction: "inflow",
        amount: 250,
        businessDate: statementDay,
        occurredAt: statementAt(10),
        reference: "E2E-MOMO-IN-1",
        externalReference: "MP240103.0910.A10001",
        status: "recorded",
        idempotencyKey: "e2e-momo-in-key",
        recordedById: workerUser.id,
      },
      {
        id: "e2e-momo-out",
        tenantId: tenantA.id,
        locationId: locationA.id,
        workerId: workerUser.id,
        type: "cash_out",
        network: "mtn",
        direction: "outflow",
        amount: 120,
        businessDate: statementDay,
        occurredAt: statementAt(25),
        reference: "E2E-MOMO-OUT-1",
        externalReference: "MP240103.0925.A10002",
        status: "recorded",
        idempotencyKey: "e2e-momo-out-key",
        recordedById: workerUser.id,
      },
    ],
  });

  // Two untouched drafts on their own business dates. The worker can open one
  // and submit a positive or shortage reconciliation without fighting the
  // one-account-per-location-per-day rule.
  const positiveDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 5));
  const shortageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 6));
  const draftDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 7));
  await prisma.dailyAccount.createMany({
    data: [
      {
        id: "e2e-daily-positive",
        tenantId: tenantA.id,
        locationId: locationA.id,
        workerId: workerUser.id,
        businessDate: positiveDate,
        status: "draft",
      },
      {
        id: "e2e-daily-shortage",
        tenantId: tenantA.id,
        locationId: locationA.id,
        workerId: workerUser.id,
        businessDate: shortageDate,
        status: "draft",
      },
      {
        id: "e2e-daily-draft",
        tenantId: tenantA.id,
        locationId: locationA.id,
        workerId: workerUser.id,
        businessDate: draftDate,
        status: "draft",
      },
    ],
  });

  await prisma.zeliEntitlement.create({
    data: {
      tenantId: tenantA.id,
      featureKey: "zeli_analytics",
      status: "active",
      source: "manual",
      reason: "E2E active subscription fixture",
      grantedByType: "platform",
    },
  });

  await prisma.zeliAvailability.upsert({
    where: { id: "global" },
    create: { id: "global", enabled: true, reason: "E2E default" },
    update: { enabled: true, reason: "E2E default" },
  });

  await prisma.platformSuperAdmin.create({
    data: {
      id: "e2e-platform-admin",
      email: "e2e-platform@test.local",
      fullName: "E2E Platform Operator",
      passwordHash,
      status: "active",
    },
  });

  // --- Corrective-fix fixtures -------------------------------------------------
  // Two tenants that differ only in the platform-granted subscription exemption.
  // Both carry a stale `pending_payment` row, so the sign-in redirect proves which
  // rule wins rather than relying on an absent subscription.
  const correctivePlan = await prisma.zeliPlan.create({
    data: {
      id: "e2e-plan",
      code: "e2e-plan",
      name: "E2E Package",
      billingInterval: "month",
      price: 169,
      currency: "GHS",
      usageAllowance: 10,
      status: "active",
      isPublic: true,
    },
  });

  const tenantD = await prisma.businessTenant.create({
    data: {
      id: "e2e-tenant-d",
      code: "E2E-D",
      name: "E2E Bloom Business D (internal testing)",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: true,
      // Recorded exactly as the Platform console records a real grant.
      subscriptionExempt: true,
      subscriptionExemptionKind: "internal_testing",
      subscriptionExemptionReason: "E2E fixture: internal testing account",
      subscriptionExemptionGrantedAt: now,
      subscriptionExemptionGrantedBy: "e2e-platform-admin",
    },
  });
  await prisma.zeliSubscription.create({
    data: {
      tenantId: tenantD.id,
      planId: correctivePlan.id,
      status: "pending_payment",
      providerReference: "ZELI-E2E-D-PENDING",
      amount: 169,
      currency: "GHS",
      periodStart: now,
    },
  });

  const tenantE = await prisma.businessTenant.create({
    data: {
      id: "e2e-tenant-e",
      code: "E2E-E",
      name: "E2E Bloom Business E (unpaid)",
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  await prisma.zeliSubscription.create({
    data: {
      tenantId: tenantE.id,
      planId: correctivePlan.id,
      status: "pending_payment",
      providerReference: "ZELI-E2E-E-PENDING",
      amount: 169,
      currency: "GHS",
      periodStart: now,
    },
  });

  await prisma.user.createMany({
    data: [
      {
        id: "e2e-user-d",
        tenantId: tenantD.id,
        email: "e2e-admin-d@test.local",
        fullName: "E2E Admin D",
        role: "admin",
        status: "active",
        passwordHash,
        momoEnabled: true,
        susuEnabled: true,
      },
      {
        id: "e2e-user-e",
        tenantId: tenantE.id,
        email: "e2e-admin-e@test.local",
        fullName: "E2E Admin E",
        role: "admin",
        status: "active",
        passwordHash,
        momoEnabled: true,
        susuEnabled: true,
      },
      {
        // An ordinary tenant owner who also holds an explicit privacy grant. The
        // grant is the only thing that opens the workspace.
        id: "e2e-privacy-user",
        tenantId: tenantA.id,
        email: "e2e-privacy@test.local",
        fullName: "E2E Privacy Reviewer",
        role: "admin",
        status: "active",
        passwordHash,
        momoEnabled: true,
        susuEnabled: true,
      },
    ],
  });
  await prisma.riskPrivacyAccess.create({
    data: {
      userId: "e2e-privacy-user",
      role: "privacy_reviewer",
      grantedById: "e2e-platform-admin",
      reason: "E2E fixture: authorised privacy reviewer",
      active: true,
    },
  });

  console.log(
    JSON.stringify(
      {
        tenantA: tenantA.code,
        tenantB: tenantB.code,
        adminA: "e2e-admin-a@test.local",
        adminB: "e2e-admin-b@test.local",
        adminC: "e2e-admin-c@test.local",
        platform: "e2e-platform@test.local",
        dailyAccountId: "e2e-daily-a",
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
