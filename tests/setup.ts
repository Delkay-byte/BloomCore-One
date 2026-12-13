/**
 * BIK Prestige Enterprise — Test Setup
 *
 * Shared Prisma client, helpers, and database cleanup utilities.
 * Tests use a dedicated SQLite test database to avoid affecting dev data.
 */

import { afterAll } from "vitest";
import { randomBytes } from "crypto";
import { createPrismaClient } from "@/lib/prisma-client";

// One deterministic countersignatory for tests. Production reads its own
// deployment configuration; these values are never used outside tests.
process.env.BLOOMCORE_AUTHORISED_SIGNATORY_NAME ??= "BloomCore Test Signatory";
process.env.BLOOMCORE_AUTHORISED_SIGNATORY_CAPACITY ??= "Authorised Signatory";
process.env.BLOOMCORE_REGISTERED_ADDRESS ??= "Synthetic test address, not a real registered office";

// Use the test database from environment variable
export const prisma = createPrismaClient();

/**
 * Release this file's SQLite handle when it finishes.
 *
 * Every test file that imports this module opens its own better-sqlite3
 * connection to the one shared `tests/test.db`. Without this, a 200-file run
 * leaves 200 handles pointing at the same file; the writers among them then
 * queue behind each other *inside* better-sqlite3's default 5000 ms busy
 * timeout, which is also Vitest's default per-test budget. A blocked statement
 * therefore consumed the whole test budget and the test was reported as
 * "timed out" even though the logic was fine. Closing per file removes the
 * contention instead of raising the timeout to hide it.
 */
afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * Clean all tables in the correct order to respect foreign key constraints.
 */
export async function cleanDatabase() {
  // One transaction keeps cleanup fast and consistent. Deletion order respects
  // foreign keys: financial children before parents, tenant-owned rows before
  // BusinessTenant. Each test file runs sequentially, so this cannot race.
  await prisma.$transaction([
    prisma.customerImportRowEvent.deleteMany(),
    prisma.customerImportRow.deleteMany(),
    prisma.customerImportBatch.deleteMany(),
    prisma.contributionAllocation.deleteMany(),
    // Phase 3: remittance links and discrepancies reference contributions and
    // remittances, so they must go first (links are RESTRICT on the contribution).
    prisma.remittanceDiscrepancy.deleteMany(),
    prisma.remittanceContribution.deleteMany(),
    prisma.contribution.deleteMany(),
    prisma.withdrawal.deleteMany(),
    // Phase 2: append-only assignment history references assignments, so it must
    // be cleaned before assignments themselves.
    prisma.collectorAssignmentEvent.deleteMany(),
    prisma.collectorCustomerAssignment.deleteMany(),
    prisma.commission.deleteMany(),
    prisma.cardFee.deleteMany(),
    prisma.collectorRemittance.deleteMany(),
    // Phase 4: approvals reference withdrawal requests; policy history and
    // step-up grants must not leak between fixtures.
    prisma.withdrawalApproval.deleteMany(),
    prisma.withdrawalPolicyHistory.deleteMany(),
    prisma.withdrawalPolicy.deleteMany(),
    prisma.stepUpGrant.deleteMany(),
    prisma.customerWithdrawalRequest.deleteMany(),
    prisma.evidenceAttachment.deleteMany(),
    prisma.susuCycle.deleteMany(),
    prisma.susuAccount.deleteMany(),
    prisma.customerDisputeEvent.deleteMany(),
    prisma.customerDispute.deleteMany(),
    prisma.customerMessageStatusEvent.deleteMany(),
    prisma.customerMessageOutbox.deleteMany(),
    prisma.messagingConsentChallenge.deleteMany(),
    prisma.messagingTemplate.deleteMany(),
    prisma.tenantMessagingConfig.deleteMany(),
    prisma.customerMessagingPreference.deleteMany(),
    // Phase 5 rows reference collectors, sessions and each other, so they must
    // be removed before the collector and customer parents.
    prisma.offlineActionRequest.deleteMany(),
    prisma.offlineSyncAttempt.deleteMany(),
    prisma.offlineTransaction.deleteMany(),
    prisma.reconciliationAdjustment.deleteMany(),
    prisma.reconciliationLine.deleteMany(),
    prisma.dailyCollectorClosing.deleteMany(),
    prisma.susuReconciliation.deleteMany(),
    prisma.reconciliationExceptionEvent.deleteMany(),
    prisma.reconciliationExceptionLink.deleteMany(),
    prisma.reconciliationExceptionCase.deleteMany(),
    prisma.customer.deleteMany(),
    prisma.collector.deleteMany(),
    prisma.expense.deleteMany(),
    prisma.momoTransaction.deleteMany(),
    prisma.branchTransferEvent.deleteMany(),
    prisma.branchTransfer.deleteMany(),
    prisma.branchAssetBalance.deleteMany(),
    prisma.branchLiquidityLine.deleteMany(),
    prisma.branchLiquiditySnapshot.deleteMany(),
    prisma.providerStatementRow.deleteMany(),
    prisma.providerStatementImport.deleteMany(),
    prisma.momoOfflineDraft.deleteMany(),
    prisma.rightsRequestCommunication.deleteMany(),
    prisma.subjectRightsRequest.deleteMany(),
    prisma.employeeNoticeAttestation.deleteMany(),
    prisma.employeePrivacyNotice.deleteMany(),
    prisma.participationAgreement.deleteMany(),
    prisma.riskLegalHold.deleteMany(),
    prisma.riskControlEvent.deleteMany(),
    prisma.riskSubjectFreeze.deleteMany(),
    prisma.riskKeyVersion.deleteMany(),
    prisma.riskPrivacyAccess.deleteMany(),
    prisma.governanceDocumentDelivery.deleteMany(),
    prisma.riskGlobalControl.deleteMany(),
    prisma.riskIntelligenceDisclosure.deleteMany(),
    prisma.agentRiskSignal.deleteMany(),
    prisma.riskIntelligenceConsent.deleteMany(),
    prisma.aiInvestigationUsage.deleteMany(),
    prisma.aiInvestigationEntitlement.deleteMany(),
    prisma.anomalyInvestigationDraft.deleteMany(),
    prisma.anomalyInvestigationComment.deleteMany(),
    prisma.anomalyInvestigationTask.deleteMany(),
    prisma.anomalyInvestigation.deleteMany(),
    prisma.anomalyFindingEvent.deleteMany(),
    prisma.anomalySuppression.deleteMany(),
    prisma.anomalyScanRun.deleteMany(),
    prisma.operationalAnomaly.deleteMany(),
    prisma.shiftRevision.deleteMany(),
    prisma.shiftHandover.deleteMany(),
    prisma.shift.deleteMany(),
    prisma.tenantOperationalPolicy.deleteMany(),
    prisma.dailyAccountRevision.deleteMany(),
    prisma.dailyAccountReconciliationFlag.deleteMany(),
    prisma.dailyAccount.deleteMany(),
    prisma.trainingCertificate.deleteMany(),
    prisma.trainingAssessmentAttempt.deleteMany(),
    prisma.trainingAttendance.deleteMany(),
    prisma.trainingAssessment.deleteMany(),
    prisma.trainingSession.deleteMany(),
    prisma.trainingEnrolment.deleteMany(),
    prisma.trainingModule.deleteMany(),
    prisma.trainingCourse.deleteMany(),
    prisma.associationTrainingRecord.deleteMany(),
    prisma.sponsorshipCoverage.deleteMany(),
    prisma.sponsorshipFunding.deleteMany(),
    prisma.associationSponsorship.deleteMany(),
    prisma.sponsor.deleteMany(),
    prisma.associationConsentRecord.deleteMany(),
    prisma.associationRoleAssignment.deleteMany(),
    prisma.associationMember.deleteMany(),
    prisma.associationZone.deleteMany(),
    prisma.association.deleteMany(),
    // Phase 8 support rows reference users and tenants, so they are removed
    // before either parent disappears.
    prisma.supportMessage.deleteMany(),
    prisma.supportEvent.deleteMany(),
    prisma.supportRequest.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.passwordResetToken.deleteMany(),
    prisma.emailVerificationToken.deleteMany(),
    prisma.deviceEnrollment.deleteMany(),
    prisma.zeliTeamTester.deleteMany(),
    prisma.zeliProviderUsage.deleteMany(),
    prisma.zeliChargeAttempt.deleteMany(),
    prisma.zeliPaymentEvent.deleteMany(),
    prisma.foundingAllocation.deleteMany(),
    // Manual payment records and tenant entitlement exceptions reference both
    // the subscription and the package, so they are removed first.
    prisma.manualSubscriptionPayment.deleteMany(),
    prisma.subscriptionEntitlementOverride.deleteMany(),
    prisma.workspaceTrialReminder.deleteMany(),
    prisma.workspaceTrial.deleteMany(),
    prisma.zeliSubscription.deleteMany(),
    prisma.zeliPlan.deleteMany(),
    prisma.zeliTenantAccess.deleteMany(),
    prisma.zeliAiTenantAuthorization.deleteMany(),
    prisma.zeliProviderControl.deleteMany(),
    prisma.zeliProviderGatewayEvent.deleteMany(),
    prisma.zeliAnalyticsDaily.deleteMany(),
    prisma.zeliAnalyticsRefresh.deleteMany(),
    prisma.zeliEntitlementEvent.deleteMany(),
    prisma.zeliEntitlement.deleteMany(),
    prisma.zeliMessage.deleteMany(),
    prisma.zeliConversation.deleteMany(),
    prisma.zeliUsage.deleteMany(),
    prisma.zeliUsagePeriod.deleteMany(),
    prisma.platformEmailOutbox.deleteMany(),
    prisma.tenantNotification.deleteMany(),
    // Job leases are process-wide, not tenant-owned: a leftover lease from an
    // earlier test would make the next sweep a silent no-op.
    prisma.systemJobLease.deleteMany(),
    prisma.accountEnquiry.deleteMany(),
    prisma.user.deleteMany(),
    prisma.location.deleteMany(),
    prisma.businessTenant.deleteMany(),
    prisma.platformAuditLog.deleteMany(),
    prisma.platformApprovalRequest.deleteMany(),
    prisma.financialApproval.deleteMany(),
    prisma.securityAlert.deleteMany(),
    prisma.securityEventRecord.deleteMany(),
    prisma.platformOidcSession.deleteMany(),
    prisma.platformOidcLink.deleteMany(),
    prisma.platformPasswordResetToken.deleteMany(),
    prisma.platformSuperAdmin.deleteMany(),
    prisma.stepUpGrant.deleteMany(),
    prisma.mfaRecoveryCode.deleteMany(),
    prisma.sessionRecord.deleteMany(),
    prisma.tabCredential.deleteMany(),
    prisma.tabProofNonce.deleteMany(),
    prisma.mfaChallengeUse.deleteMany(),
    prisma.accountRecoveryRequest.deleteMany(),
    prisma.rateLimitCounter.deleteMany(),
    prisma.authThrottle.deleteMany(),
    prisma.turnstileTokenUse.deleteMany(),
  ]);
  await prisma.zeliAvailability.upsert({
    where: { id: "global" },
    create: { id: "global", enabled: true, reason: "Test default" },
    update: { enabled: true, reason: "Test default" },
  });
}

/**
 * Create an enrolled BusinessTenant for test fixtures. Each call gets a unique
 * code so multiple tenants can coexist in isolation tests.
 */
export async function createTestTenant(
  options: {
    momo?: boolean;
    susu?: boolean;
    name?: string;
    /** Default true. Set false for no-package tenants (trials, billing flows). */
    subscription?: boolean;
  } = {}
) {
  const momoEnabled = options.momo ?? true;
  const susuEnabled = options.susu ?? true;
  const tenant = await prisma.businessTenant.create({
    data: {
      code: `T-${randomBytes(3).toString("hex").toUpperCase()}`,
      name: options.name ?? "Test Tenant",
      momoEnabled,
      susuEnabled,
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
    },
  });
  // Under the global subscription policy test tenants represent paying
  // businesses; tests that exercise unpaid behaviour create their own blocked
  // tenants directly and assert the redirect.
  if (options.subscription ?? true) await seedActiveSubscription(tenant.id);
  return tenant;
}

/**
 * Generate a unique reference ID for test operations.
 */
export function generateRefId(prefix: string): string {
  return `${prefix}-TEST-${randomBytes(4).toString("hex")}`;
}

/**
 * Create a test admin user in its own enrolled tenant (dual-module by default)
 * so tenant-guarded actions resolve a context.
 */
export async function createTestAdmin(options: {
  momo?: boolean;
  susu?: boolean;
  tenantId?: string;
  /** Default true. Set false for no-package tenants (trials, billing flows). */
  subscription?: boolean;
} = {}) {
  const bcrypt = await import("bcryptjs");
  const passwordHash = await bcrypt.hash("Test1234!", 4);
  const tenant =
    options.tenantId != null
      ? null
      : await createTestTenant({ momo: options.momo, susu: options.susu });
  const tenantId = options.tenantId ?? tenant!.id;
  // A caller-supplied tenant was created outside this helper: it still needs
  // a confirmed package, otherwise every gated action redirects to Billing.
  // Idempotent — the caller may already have seeded one via createTestTenant.
  if (options.tenantId != null && (options.subscription ?? true)) {
    const existing = await prisma.zeliSubscription.findFirst({
      where: { tenantId: options.tenantId, status: "active" },
      select: { id: true },
    });
    if (!existing) await seedActiveSubscription(options.tenantId);
  }
  const user = await prisma.user.create({
    data: {
      email: `test-admin-${randomBytes(8).toString("hex")}@bikprestige.com`,
      fullName: "Test Admin",
      role: "admin",
      status: "active",
      passwordHash,
      momoEnabled: options.momo ?? true,
      susuEnabled: options.susu ?? true,
      tenantId,
    },
  });
  await prisma.businessTenant.update({
    where: { id: tenantId },
    data: { primaryAdminUserId: user.id },
  });
  return user;
}

/**
 * Create a test Susu customer with account and first cycle.
 */
export async function createTestCustomer(
  adminId: string,
  dailyContribution: number,
  suffix: string
) {
  const admin = await prisma.user.findUnique({ where: { id: adminId } });
  const tenantId = admin?.tenantId ?? null;
  const customer = await prisma.customer.create({
    data: {
      customerId: `BIK-C-TEST-${suffix}`,
      fullName: `Test Customer ${suffix}`,
      phone: `+23327000${suffix}`,
      status: "active",
      tenantId,
    },
  });

  const account = await prisma.susuAccount.create({
    data: {
      accountId: `BIK-S-TEST-${suffix}`,
      customerId: customer.id,
      dailyContribution,
      status: "active",
      cardCustody: "customer",
      tenantId,
    },
  });

  // Record card fee (GH₵10)
  await prisma.cardFee.create({
    data: {
      accountId: account.id,
      amount: 10,
      recordedById: adminId,
      notes: "Initial card purchase",
      tenantId,
    },
  });

  const now = new Date();
  const cycle = await prisma.susuCycle.create({
    data: {
      accountId: account.id,
      cycleNumber: 1,
      startDate: new Date(now.getFullYear(), now.getMonth(), 1),
      endDate: new Date(now.getFullYear(), now.getMonth(), 31),
      dailyContribution,
      status: "active",
      commissionCharged: false,
      tenantId,
    },
  });

  return { customer, account, cycle };
}

/**
 * Record a contribution and allocate it across outstanding days.
 * This mirrors the business logic in susu-contribution.actions.ts.
 */
export async function recordContribution(
  accountId: string,
  cycleId: string,
  amount: number,
  adminId: string
) {
  const referenceId = generateRefId("CON");
  const cycle = await prisma.susuCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) throw new Error("Cycle not found");

  const dailyContribution = Number(cycle.dailyContribution);

  const contribution = await prisma.contribution.create({
    data: {
      accountId,
      cycleId,
      amount,
      collectionDate: new Date(),
      channel: "direct_office",
      recordedById: adminId,
      referenceId,
    },
  });

  // Allocation logic: calculate how many days this covers
  const daysCovered = Math.floor(amount / dailyContribution);
  const existingAllocations = await prisma.contributionAllocation.findMany({
    where: { contribution: { cycleId } },
  });
  const paidDays = new Set(existingAllocations.map((a) => a.cycleDay));

  const allocations: { contributionId: string; cycleDay: number; amount: number }[] = [];
  let daysAllocated = 0;
  for (let day = 1; day <= 31 && daysAllocated < daysCovered; day++) {
    if (!paidDays.has(day)) {
      allocations.push({ contributionId: contribution.id, cycleDay: day, amount: dailyContribution });
      daysAllocated++;
    }
  }
  if (allocations.length > 0) {
    await prisma.contributionAllocation.createMany({ data: allocations });
  }

  return {
    contribution,
    daysAllocated,
    allocatedAmount: daysAllocated * dailyContribution,
    unallocatedAmount: amount - daysAllocated * dailyContribution,
  };
}

/**
 * Process a withdrawal.
 * This mirrors the business logic in susu-withdrawal.actions.ts.
 */
export async function processWithdrawal(
  accountId: string,
  cycleId: string,
  requestedAmount: number,
  adminId: string
) {
  const cycle = await prisma.susuCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) throw new Error("Cycle not found");

  const dailyContribution = Number(cycle.dailyContribution);

  const cycleContributions = await prisma.contribution.findMany({ where: { cycleId } });
  const cycleWithdrawals = await prisma.withdrawal.findMany({ where: { cycleId, status: "completed" } });
  const cycleCommissions = await prisma.commission.findMany({ where: { cycleId } });

  const totalContributed = cycleContributions.reduce((sum, c) => sum + Number(c.amount), 0);
  const totalWithdrawn = cycleWithdrawals.reduce((sum, w) => sum + Number(w.netAmount), 0);
  const totalCommissions = cycleCommissions.reduce((sum, c) => sum + Number(c.amount), 0);
  const currentBalance = totalContributed - totalWithdrawn - totalCommissions;

  let commissionAmount = 0;
  if (!cycle.commissionCharged) {
    commissionAmount = dailyContribution;
  }

  const availableAfterCommission = currentBalance - commissionAmount;

  if (requestedAmount > availableAfterCommission) {
    throw new Error(`Insufficient balance: available ${availableAfterCommission.toFixed(2)}`);
  }

  const remainingBalance = availableAfterCommission - requestedAmount;
  const referenceId = generateRefId("WDR");

  const result = await prisma.$transaction(async (tx) => {
    if (commissionAmount > 0) {
      await tx.commission.create({
        data: {
          accountId,
          cycleId,
          amount: commissionAmount,
          basis: "one_day_contribution",
          triggeredBy: "first_withdrawal",
          recordedById: adminId,
        },
      });
      await tx.susuCycle.update({
        where: { id: cycleId },
        data: { commissionCharged: true },
      });
    }

    const withdrawal = await tx.withdrawal.create({
      data: {
        accountId,
        cycleId,
        requestedAmount,
        commissionAmount,
        netAmount: requestedAmount,
        remainingBalance,
        status: "completed",
        authorizedById: adminId,
        referenceId,
      },
    });

    return { withdrawal, commissionAmount, netAmount: requestedAmount, remainingBalance };
  });

  return result;
}

/**
 * Calculate the independent financial invariant for a cycle.
 */
export async function calculateCycleBalance(cycleId: string) {
  const totalContributions = await prisma.contribution.aggregate({
    where: { cycleId },
    _sum: { amount: true },
  });

  const totalWithdrawals = await prisma.withdrawal.aggregate({
    where: { cycleId, status: "completed" },
    _sum: { netAmount: true },
  });

  const totalCommissions = await prisma.commission.aggregate({
    where: { cycleId },
    _sum: { amount: true },
  });

  const gross = Number(totalContributions._sum.amount || 0);
  const withdrawn = Number(totalWithdrawals._sum.netAmount || 0);
  const commissions = Number(totalCommissions._sum.amount || 0);

  return { gross, withdrawn, commissions, balance: gross - withdrawn - commissions };
}

/**
 * Give a tenant a confirmed, far-from-expiring package.
 *
 * Under the global subscription policy an ordinary tenant without a
 * confirmed active package is redirected to Billing & Plan. Most tests are
 * not about billing: their tenants represent paying businesses, so fixtures
 * call this once per tenant. Tests that specifically exercise unpaid
 * behaviour create no package and assert the redirect instead.
 */
export async function seedActiveSubscription(
  tenantId: string,
  options: { months?: number } = {}
): Promise<void> {
  const months = options.months ?? 6;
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
      tenantId,
      planId: plan.id,
      status: "active",
      provider: "paystack",
      providerReference: `TEST-SUB-${Math.random().toString(36).slice(2, 12)}`,
      amount: 150,
      currency: "GHS",
      billingTerm: "monthly",
      standardAmount: 150,
      periodStart: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      periodEnd: new Date(Date.now() + months * 30 * 24 * 60 * 60 * 1000),
    },
  });
}
