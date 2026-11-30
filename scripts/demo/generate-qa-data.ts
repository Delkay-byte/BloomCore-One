/**
 * QA / demonstration business generator.
 *
 * Creates ONE obviously-synthetic tenant for demonstrations and operator
 * training. Specification: docs/testing/QA-DEMONSTRATION-DATA.md.
 *
 * Safety, in order of evaluation:
 *   1. QA_DEMO_CONFIRM must be CREATE_SYNTHETIC_DEMO_TENANT.
 *   2. NODE_ENV must not be production.
 *   3. DATABASE_URL must be a loopback/SQLite target; known hosted providers
 *      are refused by host.
 *   4. Only the tenant whose code is QA-DEMO is created or deleted. After the
 *      connection opens, the database is re-checked: an existing QA-DEMO row
 *      must carry the expected name, and every row written carries that
 *      tenant id.
 *
 * Dry run is the default. Pass --apply to write. Pass --reset to remove the
 * synthetic tenant first (only rows whose tenantId is QA-DEMO).
 *
 * No credential is printed, logged or committed. Staff accounts are unusable
 * (random hash) unless the owner supplies QA_DEMO_ADMIN_PASSWORD_HASH, and
 * every account is flagged forcePasswordReset.
 */

import { randomBytes } from "node:crypto";
import { hashPassword } from "../../src/lib/auth";
import { openAuditRetentionWindow } from "../../src/lib/audit-retention";
import { createPrismaClient, databaseUrl } from "../../src/lib/prisma-client";

export const QA_TENANT_CODE = "QA-DEMO";
export const QA_TENANT_ID = "qa-demo-tenant";
export const QA_TENANT_NAME = "MaaCash Demonstration Co. (synthetic)";
export const QA_CONFIRM = "CREATE_SYNTHETIC_DEMO_TENANT";
export const QA_BATCH_PREFIX = "QA-DEMO";

const HOSTED_PROVIDER_HOSTS = [
  "neon.tech",
  "render.com",
  "supabase.co",
  "supabase.com",
  "amazonaws.com",
  "azure.com",
  "digitalocean.com",
  "railway.app",
  "fly.dev",
  "planetscale.com",
  "madave",
];

export type QaProfile = "standard" | "small";

export interface QaPlan {
  profile: QaProfile;
  branches: number;
  staff: number;
  customers: number;
  contributions: number;
  withdrawals: number;
  dailyAccounts: number;
  remittances: number;
  discrepancies: number;
  disputes: number;
  approvals: number;
  auditRows: number;
}

const PLANS: Record<QaProfile, QaPlan> = {
  standard: {
    profile: "standard",
    branches: 5,
    staff: 9,
    customers: 100,
    contributions: 520,
    withdrawals: 60,
    dailyAccounts: 60,
    remittances: 20,
    discrepancies: 15,
    disputes: 10,
    approvals: 6,
    auditRows: 900,
  },
  small: {
    profile: "small",
    branches: 5,
    staff: 9,
    customers: 12,
    contributions: 60,
    withdrawals: 12,
    dailyAccounts: 12,
    remittances: 4,
    discrepancies: 3,
    disputes: 3,
    approvals: 2,
    auditRows: 120,
  },
};

export function planFor(profile: QaProfile): QaPlan {
  return { ...PLANS[profile] };
}

/** Gate 1-3. Throws a message the operator can act on. */
export function assertGenerationAllowed(env: Record<string, string | undefined>): void {
  if (env.QA_DEMO_CONFIRM !== QA_CONFIRM) {
    throw new Error(
      "Refusing to run: set QA_DEMO_CONFIRM=" + QA_CONFIRM + " to create or reset the synthetic tenant."
    );
  }
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run: NODE_ENV is production.");
  }
  const url = env.DATABASE_URL ?? "";
  const lowered = url.toLowerCase();
  if (!lowered) throw new Error("Refusing to run: DATABASE_URL is not set.");
  if (HOSTED_PROVIDER_HOSTS.some((host) => lowered.includes(host))) {
    throw new Error(
      "Refusing to run: DATABASE_URL names a hosted provider, not a disposable local database."
    );
  }
  if (!lowered.startsWith("file:")) {
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      throw new Error("Refusing to run: DATABASE_URL is not a valid connection string.");
    }
    if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
      throw new Error("Refusing to run: only a loopback PostgreSQL host is accepted, got " + host + ".");
    }
  }
}

interface RngState { value: number }
function next(rng: RngState): number {
  rng.value |= 0;
  rng.value = (rng.value + 0x6d2b79f5) | 0;
  let t = Math.imul(rng.value ^ (rng.value >>> 15), 1 | rng.value);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function pick<T>(rng: RngState, values: readonly T[]): T {
  return values[Math.floor(next(rng) * values.length) % values.length];
}

const FIRST_NAMES = ["Akosua", "Kofi", "Yaa", "Kwame", "Adwoa", "Kwesi", "Abena", "Kojo", "Efua", "Yaw", "Ama", "Kweku", "Esi", "Fiifi", "Akua", "Nii", "Mansa", "Sefa", "Adjoa", "Kwabena"];
const LAST_NAMES = ["Mensah", "Owusu", "Adjei", "Boateng", "Asante", "Osei", "Danso", "Agyapong", "Antwi", "Sarpong"];
const BRANCHES = [
  { code: "QA-ACC", name: "Accra Central" },
  { code: "QA-KUM", name: "Kumasi Adum" },
  { code: "QA-TAK", name: "Takoradi Market" },
  { code: "QA-TAM", name: "Tamale Lamashegu" },
  { code: "QA-CC", name: "Cape Coast Kotokuraba" },
];
const CUSTOMER_OFFSETS = [1, 3, 7, 12, 20, 27];

export interface QaSummary {
  batch: string;
  profile: QaProfile;
  tenantId: string;
  created: boolean;
  counts: Record<string, number>;
  totals: { contributionsCedis: number; withdrawalsCedis: number; commissionCedis: number };
}

function day(date: Date, offsetDays: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + offsetDays);
  copy.setUTCHours(9, 0, 0, 0);
  return copy;
}

export async function runQaGenerator(options: {
  profile?: QaProfile;
  apply?: boolean;
  reset?: boolean;
  now?: Date;
  client?: ReturnType<typeof createPrismaClient>;
  env?: Record<string, string | undefined>;
} = {}): Promise<QaSummary> {
  const env = options.env ?? (process.env as Record<string, string | undefined>);
  assertGenerationAllowed(env);
  const profile = options.profile ?? "standard";
  const plan = planFor(profile);
  const now = options.now ?? new Date();
  const prisma = options.client ?? createPrismaClient(databaseUrl());
  const ownsClient = !options.client;
  try {
    const existing = await prisma.businessTenant.findFirst({
      where: { OR: [{ id: QA_TENANT_ID }, { code: QA_TENANT_CODE }] },
    });
    if (existing && existing.name !== QA_TENANT_NAME) {
      throw new Error(
        "Refusing to run: a tenant with code " + QA_TENANT_CODE + " exists with a different name; refusing to touch it."
      );
    }
    if (options.reset && existing) await removeQaTenant(prisma);
    const seeded = existing && !options.reset ? await readSummary(prisma, profile) : null;
    if (seeded) {
      return { ...seeded, created: false };
    }
    if (!options.apply) {
      return {
        batch: QA_BATCH_PREFIX + ":" + profile + ":dry-run",
        profile,
        tenantId: QA_TENANT_ID,
        created: false,
        counts: {
          branches: plan.branches,
          staff: plan.staff,
          customers: plan.customers,
          contributions: plan.contributions,
          withdrawals: plan.withdrawals,
          dailyAccounts: plan.dailyAccounts,
          remittances: plan.remittances,
          discrepancies: plan.discrepancies,
          disputes: plan.disputes,
          approvals: plan.approvals,
          auditRows: plan.auditRows,
        },
        totals: { contributionsCedis: 0, withdrawalsCedis: 0, commissionCedis: 0 },
      };
    }
    const summary = await seedTenant(prisma, plan, now, env);
    return summary;
  } finally {
    if (ownsClient) await prisma.$disconnect();
  }
}
export async function removeQaTenant(prisma: ReturnType<typeof createPrismaClient>): Promise<void> {
  const tenantId = QA_TENANT_ID;
  await prisma.$transaction(async (tx) => {
    await tx.customerDisputeEvent.deleteMany({ where: { tenantId } });
    // Early builds of this generator wrote disputes without a tenantId; the
    // deterministic id prefix still identifies them, so clean-up stays scoped.
    await tx.customerDispute.deleteMany({
      where: { OR: [{ tenantId }, { id: { startsWith: tenantId } }] },
    });
    await tx.remittanceDiscrepancy.deleteMany({ where: { tenantId } });
    await tx.remittanceContribution.deleteMany({ where: { tenantId } });
    await tx.commission.deleteMany({ where: { tenantId } });
    await tx.withdrawal.deleteMany({ where: { tenantId } });
    await tx.contributionAllocation.deleteMany({ where: { tenantId } });
    await tx.contribution.deleteMany({ where: { tenantId } });
    await tx.financialApproval.deleteMany({ where: { tenantId } });
    await tx.dailyAccountRevision.deleteMany({ where: { tenantId } });
    await tx.dailyAccount.deleteMany({ where: { tenantId } });
    await tx.collectorRemittance.deleteMany({ where: { tenantId } });
    await tx.collectorCustomerAssignment.deleteMany({ where: { tenantId } });
    await tx.collector.deleteMany({ where: { tenantId } });
    await tx.susuCycle.deleteMany({ where: { tenantId } });
    await tx.susuAccount.deleteMany({ where: { tenantId } });
    await tx.customer.deleteMany({ where: { tenantId } });
    await tx.user.deleteMany({ where: { tenantId } });
    await tx.location.deleteMany({ where: { tenantId } });
    // Audit rows are append-only. Deleting this synthetic tenant's rows is a
    // retention purge, so it opens the same window every other caller must open;
    // on PostgreSQL a reset therefore needs the retention role, and on SQLite
    // the window is a no-op and is safe under the local sandbox only.
    await openAuditRetentionWindow(tx);
    await tx.auditLog.deleteMany({ where: { tenantId } });
    await tx.businessTenant.deleteMany({ where: { id: tenantId } });
  });
}

async function readSummary(
  prisma: ReturnType<typeof createPrismaClient>,
  profile: QaProfile
): Promise<QaSummary> {
  const tenantId = QA_TENANT_ID;
  const [branches, staff, customers, contributions, withdrawals, dailyAccounts, remittances, discrepancies, disputes, approvals, auditRows] =
    await Promise.all([
      prisma.location.count({ where: { tenantId } }),
      prisma.user.count({ where: { tenantId } }),
      prisma.customer.count({ where: { tenantId } }),
      prisma.contribution.count({ where: { tenantId, NOT: { reversalOfId: null } } }),
      prisma.withdrawal.count({ where: { tenantId } }),
      prisma.dailyAccount.count({ where: { tenantId } }),
      prisma.collectorRemittance.count({ where: { tenantId } }),
      prisma.remittanceDiscrepancy.count({ where: { tenantId } }),
      prisma.customerDispute.count({ where: { tenantId } }),
      prisma.financialApproval.count({ where: { tenantId } }),
      prisma.auditLog.count({ where: { tenantId } }),
    ]);
  const sums = await prisma.contribution.aggregate({
    where: { tenantId, reversalOfId: null },
    _sum: { amount: true },
  });
  const paid = await prisma.withdrawal.aggregate({ where: { tenantId }, _sum: { netAmount: true } });
  const commission = await prisma.commission.aggregate({ where: { tenantId }, _sum: { amount: true } });
  return {
    batch: QA_BATCH_PREFIX + ":" + profile + ":" + QA_TENANT_ID,
    profile,
    tenantId,
    created: true,
    counts: {
      branches,
      staff,
      customers,
      contributions,
      withdrawals,
      dailyAccounts,
      remittances,
      discrepancies,
      disputes,
      approvals,
      auditRows,
    },
    totals: {
      contributionsCedis: Number(sums._sum.amount ?? 0),
      withdrawalsCedis: Number(paid._sum.netAmount ?? 0),
      commissionCedis: Number(commission._sum.amount ?? 0),
    },
  };
}

async function seedTenant(
  prisma: ReturnType<typeof createPrismaClient>,
  plan: QaPlan,
  now: Date,
  env: Record<string, string | undefined>
): Promise<QaSummary> {
  const tenantId = QA_TENANT_ID;
  const rng: RngState = { value: 20261129 };
  const passwordHash =
    env.QA_DEMO_ADMIN_PASSWORD_HASH && env.QA_DEMO_ADMIN_PASSWORD_HASH.startsWith("$2")
      ? env.QA_DEMO_ADMIN_PASSWORD_HASH
      : await hashPassword(randomBytes(24).toString("hex"));

  const branchRows = BRANCHES.slice(0, plan.branches).map((branch, index) => ({
    id: QA_TENANT_ID + "-branch-" + (index + 1),
    tenantId,
    code: branch.code,
    name: branch.name,
    status: "active",
  }));

  const adminA = { id: tenantId + "-user-admin-a", email: "qa-admin-a@demo.invalid", name: "QA Owner Administrator" };
  const adminB = { id: tenantId + "-user-admin-b", email: "qa-admin-b@demo.invalid", name: "QA Second Administrator" };
  const supervisors = branchRows.map((branch, index) => ({
    id: tenantId + "-user-supervisor-" + (index + 1),
    email: "qa-supervisor-" + (index + 1) + "@demo.invalid",
    name: "QA Supervisor " + (index + 1),
    branchId: branch.id,
  }));
  const collectors = branchRows.map((branch, index) => ({
    id: tenantId + "-user-collector-" + (index + 1),
    email: "qa-collector-" + (index + 1) + "@demo.invalid",
    name: "QA Collector " + (index + 1),
    branchId: branch.id,
    collectorId: tenantId + "-collector-" + (index + 1),
  }));

  const customerCount = plan.customers;
  const customers = Array.from({ length: customerCount }, (_, index) => {
    const id = tenantId + "-customer-" + (index + 1);
    const branch = branchRows[index % branchRows.length];
    const collector = collectors[index % collectors.length];
    return {
      id,
      customerId: "QA-C-" + String(index + 1).padStart(4, "0"),
      fullName: pick(rng, FIRST_NAMES) + " " + pick(rng, LAST_NAMES),
      phone: "+2330000" + String(1000 + index).slice(1),
      accountId: tenantId + "-account-" + (index + 1),
      accountNumber: "QA-S-" + String(index + 1).padStart(4, "0"),
      cycleId: tenantId + "-cycle-" + (index + 1),
      branchId: branch.id,
      collectorId: collector.collectorId,
      dailyContribution: index % 2 === 0 ? 10 : 20,
    };
  });

  const cycleStart = day(now, -30);
  const cycleEnd = day(now, 0);
  const contributions: Array<{
    id: string; referenceId: string; accountId: string; cycleId: string; branchId: string;
    amount: number; collectionDate: Date; channel: string; collectorId: string | null;
    reversalOfId?: string | null;
  }> = [];
  const reversedOriginals = new Set<string>();
  let sequence = 0;
  while (contributions.length < plan.contributions) {
    const customer = customers[sequence % customers.length];
    const offset = CUSTOMER_OFFSETS[Math.floor(sequence / customers.length) % CUSTOMER_OFFSETS.length];
    sequence += 1;
    if (sequence > plan.contributions * 20) break;
    if (offset > 29) continue;
    const referenceId = "QA-CONTRIB-" + String(sequence).padStart(5, "0");
    const viaCollector = sequence % 3 !== 0;
    contributions.push({
      id: tenantId + "-contribution-" + String(sequence).padStart(5, "0"),
      referenceId,
      accountId: customer.accountId,
      cycleId: customer.cycleId,
      branchId: customer.branchId,
      amount: customer.dailyContribution,
      collectionDate: day(cycleStart, offset),
      channel: viaCollector ? "collector" : "direct_office",
      collectorId: viaCollector ? customer.collectorId : null,
    });
    if (sequence % 25 === 0) reversedOriginals.add(referenceId);
  }

  const reversals = contributions
    .filter((row) => reversedOriginals.has(row.referenceId))
    .map((row, index) => ({
      id: tenantId + "-contribution-reversal-" + String(index + 1).padStart(3, "0"),
      referenceId: row.referenceId + "-REV",
      accountId: row.accountId,
      cycleId: row.cycleId,
      branchId: row.branchId,
      amount: -row.amount,
      collectionDate: day(row.collectionDate, 1),
      channel: "direct_office",
      collectorId: null,
      reversalOfId: row.id,
    }));
  const netContributions = contributions.filter((row) => !reversedOriginals.has(row.referenceId));

  const balances = new Map<string, number>();
  for (const row of netContributions) {
    balances.set(row.accountId, (balances.get(row.accountId) ?? 0) + row.amount);
  }

  const withdrawals: Array<{
    id: string; referenceId: string; accountId: string; cycleId: string; branchId: string;
    requestedAmount: number; commissionAmount: number; netAmount: number; remainingBalance: number;
    status: string; createdAt: Date;
  }> = [];
  const commissions: Array<{
    id: string; accountId: string; cycleId: string; amount: number; createdAt: Date;
  }> = [];
  // A first withdrawal always costs one day's contribution in commission, so
  // the account needs three days' worth to leave a positive payout.
  const withdrawable = customers.filter(
    (customer) => (balances.get(customer.accountId) ?? 0) >= customer.dailyContribution * 3
  );
  for (let index = 0; index < Math.min(plan.withdrawals, withdrawable.length); index += 1) {
    const customer = withdrawable[index];
    const balance = balances.get(customer.accountId) ?? 0;
    const requested = Math.min(balance - customer.dailyContribution, customer.dailyContribution * 2);
    const isFirst = !commissions.some((row) => row.accountId === customer.accountId);
    const commission = isFirst ? customer.dailyContribution : 0;
    const net = requested - commission;
    const remaining = balance - requested;
    balances.set(customer.accountId, remaining);
    const status = index >= plan.withdrawals - 5 ? (index % 2 === 0 ? "pending" : "rejected") : "completed";
    const createdAt = day(cycleEnd, -((index % 20) + 1));
    withdrawals.push({
      id: tenantId + "-withdrawal-" + String(index + 1).padStart(3, "0"),
      referenceId: "QA-WD-" + String(index + 1).padStart(4, "0"),
      accountId: customer.accountId,
      cycleId: customer.cycleId,
      branchId: customer.branchId,
      requestedAmount: requested,
      commissionAmount: commission,
      netAmount: net,
      remainingBalance: remaining,
      status,
      createdAt,
    });
    if (commission > 0) {
      commissions.push({
        id: tenantId + "-commission-" + String(index + 1).padStart(3, "0"),
        accountId: customer.accountId,
        cycleId: customer.cycleId,
        amount: commission,
        createdAt,
      });
    }
  }
  // ---- Remittances: one per collector per week, five declared short ----------
  const remittances: Array<{
    id: string; referenceId: string; collectorId: string; branchId: string;
    expectedAmount: number; remittedAmount: number; variance: number; status: string;
    createdAt: Date; links: Array<{ contributionId: string; amount: number }>;
  }> = [];
  for (const collector of collectors) {
    const mine = contributions.filter((row) => row.collectorId === collector.collectorId);
    const chunkSize = Math.max(1, Math.ceil(mine.length / 4));
    for (let week = 0; week < 4; week += 1) {
      const chunk = mine.slice(week * chunkSize, (week + 1) * chunkSize);
      if (chunk.length === 0) continue;
      const expected = chunk.reduce((total, row) => total + row.amount, 0);
      const index = remittances.length;
      const short = index < 5 ? 50 : 0;
      remittances.push({
        id: tenantId + "-remittance-" + String(index + 1).padStart(3, "0"),
        referenceId: "QA-REM-" + String(index + 1).padStart(4, "0"),
        collectorId: collector.collectorId,
        branchId: collector.branchId,
        expectedAmount: expected,
        remittedAmount: Math.max(0, expected - short),
        variance: short > 0 ? -short : 0,
        status: short > 0 ? "disputed" : "verified",
        createdAt: day(cycleStart, 7 * (week + 1)),
        links: chunk.map((row) => ({ contributionId: row.id, amount: row.amount })),
      });
    }
  }
  const selectedRemittances = remittances.slice(0, plan.remittances);

  // ---- Discrepancies: spread over the remittances with a variance ------------
  const discrepancies: Array<{
    id: string; remittanceId: string; type: string; expectedAmount: number;
    declaredAmount: number; receivedAmount: number; variance: number; status: string; createdAt: Date;
  }> = [];
  const withVariance = selectedRemittances.filter((row) => row.variance !== 0);
  for (let index = 0; index < plan.discrepancies; index += 1) {
    const remittance = withVariance[index % withVariance.length];
    if (!remittance) break;
    const ordinal = Math.floor(index / withVariance.length);
    const resolved = index < 9;
    discrepancies.push({
      id: tenantId + "-discrepancy-" + String(index + 1).padStart(3, "0"),
      remittanceId: remittance.id,
      type: ordinal === 0 ? "shortfall" : "unlinked_cash",
      expectedAmount: ordinal === 0 ? Math.abs(remittance.variance) : 0,
      declaredAmount: 0,
      receivedAmount: ordinal === 0 ? Math.abs(remittance.variance) : 0,
      variance: ordinal === 0 ? Math.abs(remittance.variance) : 0,
      status: resolved ? "resolved" : "open",
      createdAt: day(remittance.createdAt, 1),
    });
  }

  // ---- Daily accounts: one per branch per day, some corrected or held --------
  const dailyAccounts: Array<{
    id: string; locationId: string; workerId: string; businessDate: Date;
    totalCashReceived: number; closingCash: number; status: string; revision: number;
    receivedCedis: number;
  }> = [];
  let dailyIndex = 0;
  for (let branchIndex = 0; branchIndex < branchRows.length; branchIndex += 1) {
    const branch = branchRows[branchIndex];
    for (let d = 0; d < Math.ceil(plan.dailyAccounts / branchRows.length); d += 1) {
      dailyIndex += 1;
      if (dailyIndex > plan.dailyAccounts) break;
      const businessDate = day(now, -(d + 1));
      const received = netContributions
        .filter((row) => row.branchId === branch.id && row.collectionDate.toDateString() === businessDate.toDateString())
        .reduce((total, row) => total + row.amount, 0);
      const corrected = dailyIndex % 5 === 0;
      const held = !corrected && dailyIndex % 20 === 0;
      dailyAccounts.push({
        id: tenantId + "-daily-" + String(dailyIndex).padStart(3, "0"),
        locationId: branch.id,
        workerId: supervisors[branchIndex].id,
        businessDate,
        totalCashReceived: received,
        closingCash: received,
        status: corrected ? "corrected" : held ? "submitted" : "reviewed",
        revision: corrected ? 1 : 0,
        receivedCedis: received,
      });
    }
  }

  // ---- Disputes: ten, in the four states the customer desk uses --------------
  const disputeStatuses = ["open", "open", "open", "open", "under_review", "under_review", "resolved_upheld", "resolved_upheld", "resolved_declined", "resolved_declined"];
  const disputeSubjects = netContributions.slice(0, plan.disputes);
  const disputes = disputeSubjects.map((row, index) => {
    const customer = customers.find((candidate) => candidate.accountId === row.accountId)!;
    return {
      id: tenantId + "-dispute-" + String(index + 1).padStart(3, "0"),
      tenantId,
      reference: "QA-DSP-" + String(index + 1).padStart(4, "0"),
      customerId: customer.id,
      accountId: customer.accountId,
      subjectType: "contribution",
      subjectId: row.id,
      subjectReference: row.referenceId,
      subjectAmount: row.amount,
      cycleNumber: 1,
      category: index % 4 === 0 ? "not_received" : index % 4 === 1 ? "wrong_amount" : index % 4 === 2 ? "duplicate_charge" : "other",
      details: "Synthetic demonstration dispute: the customer questions this receipt.",
      status: disputeStatuses[index % disputeStatuses.length],
      openedByType: "customer",
      openedById: customer.id,
      resolutionNote: disputeStatuses[index % disputeStatuses.length].startsWith("resolved") ? "Demonstration resolution recorded by the approved control." : null,
      resolutionById: disputeStatuses[index % disputeStatuses.length].startsWith("resolved") ? adminA.id : null,
      resolvedAt: disputeStatuses[index % disputeStatuses.length].startsWith("resolved") ? day(now, -(index + 1)) : null,
      assignedToId: supervisors[index % supervisors.length].id,
      priority: index % 5 === 0 ? "high" : "normal",
    };
  });

  // ---- Approvals: pending, consumed, rejected and expired --------------------
  const completedWithdrawals = withdrawals.filter((row) => row.status === "completed");
  const approvalPlan = [
    { status: "pending" },
    { status: "pending" },
    { status: "pending" },
    { status: "consumed" },
    { status: "rejected" },
    { status: "expired" },
  ].slice(0, plan.approvals);
  const approvals = approvalPlan.map((entry, index) => {
    const withdrawal = completedWithdrawals[index % Math.max(1, completedWithdrawals.length)];
    const decided = entry.status !== "pending" && entry.status !== "expired";
    return {
      id: tenantId + "-approval-" + String(index + 1).padStart(3, "0"),
      tenantId,
      action: "susu.withdrawal.reverse",
      targetType: "withdrawal",
      targetId: withdrawal.id,
      scopeBranchId: withdrawal.branchId,
      amountMinor: withdrawal.netAmount * 100,
      payloadHash: "qa-demo-payload-" + index,
      policyVersionIds: null,
      requestKey: "qa-demo-" + plan.profile + "-approval-" + index,
      reason: "Demonstration: customer reported the payout was not received.",
      requestedBy: adminA.id,
      status: entry.status,
      approvedBy: decided ? adminB.id : null,
      decidedAt: decided ? day(now, -1) : null,
      consumedAt: entry.status === "consumed" ? day(now, -1) : null,
      expiresAt: entry.status === "expired" ? day(now, -2) : day(now, 2),
    };
  });

  // ---- Audit trail: one row per movement plus security events ----------------
  const auditRows: Array<Record<string, unknown>> = [];
  const pushAudit = (action: string, entityType: string, entityId: string, branchId: string | null, at: Date) => {
    auditRows.push({
      id: tenantId + "-audit-" + String(auditRows.length + 1).padStart(5, "0"),
      tenantId,
      branchId,
      userId: adminA.id,
      actorName: adminA.name,
      actorRole: "admin",
      actorType: "user",
      action,
      entityType,
      entityId,
      details: JSON.stringify({ synthetic: true, batch: QA_BATCH_PREFIX + ":" + plan.profile }),
      createdAt: at,
    });
  };
  for (const row of netContributions) pushAudit("susu.contribution.recorded", "contribution", row.id, row.branchId, row.collectionDate);
  for (const row of withdrawals) pushAudit("susu.withdrawal." + row.status, "withdrawal", row.id, row.branchId, row.createdAt);
  for (const row of selectedRemittances) pushAudit("susu.remittance.declared", "collectorRemittance", row.id, row.branchId, row.createdAt);
  for (const row of disputes) pushAudit("susu.dispute.opened", "customerDispute", row.id, null, day(now, -3));
  while (auditRows.length < plan.auditRows) {
    const index = auditRows.length;
    pushAudit(
      index % 3 === 0 ? "auth.login.succeeded" : index % 3 === 1 ? "auth.step_up.granted" : "security.permission.denied",
      "securityEvent",
      tenantId + "-security-" + String(index).padStart(5, "0"),
      branchRows[index % branchRows.length].id,
      day(now, -(index % 20))
    );
  }

  // ---- One transaction: the demo either exists completely or not at all ------
  await prisma.$transaction(async (tx) => {
    await tx.businessTenant.create({
      data: {
        id: tenantId,
        code: QA_TENANT_CODE,
        name: QA_TENANT_NAME,
        legalName: QA_TENANT_NAME,
        contactEmail: "qa-demo@demo.invalid",
        contactPhone: "+233000000000",
        susuEnabled: true,
        status: "ACTIVE",
        onboardingStatus: "COMPLETED",
        primaryAdminUserId: adminA.id,
        activatedAt: cycleStart,
        subscriptionExempt: true,
        subscriptionExemptionKind: "internal_demonstration",
        subscriptionExemptionReason: "Synthetic QA/demonstration tenant; no subscription is charged.",
        subscriptionExemptionGrantedAt: now,
        subscriptionExemptionGrantedBy: "qa-generator",
      },
    });
    await tx.location.createMany({ data: branchRows });
    await tx.user.createMany({
      data: [
        { id: adminA.id, tenantId, email: adminA.email, fullName: adminA.name, role: "admin", status: "active", passwordHash, susuEnabled: true, forcePasswordReset: true },
        { id: adminB.id, tenantId, email: adminB.email, fullName: adminB.name, role: "admin", status: "active", passwordHash, susuEnabled: true, forcePasswordReset: true },
        ...supervisors.map((row) => ({ id: row.id, tenantId, email: row.email, fullName: row.name, role: "worker", status: "active", passwordHash, susuEnabled: true, locationId: row.branchId, forcePasswordReset: true })),
        ...collectors.map((row) => ({ id: row.id, tenantId, email: row.email, fullName: row.name, role: "collector", status: "active", passwordHash, susuEnabled: true, locationId: row.branchId, forcePasswordReset: true })),
      ],
    });
    await tx.collector.createMany({
      data: collectors.map((row) => ({ id: row.collectorId, tenantId, branchId: row.branchId, userId: row.id, status: "active" })),
    });
    await tx.customer.createMany({
      data: customers.map((row) => ({
        id: row.id,
        tenantId,
        customerId: row.customerId,
        fullName: row.fullName,
        phone: row.phone,
        status: "active",
        registeredVia: "office",
        registeredById: adminA.id,
        registeredBranchId: row.branchId,
        registeredAt: cycleStart,
      })),
    });
    await tx.susuAccount.createMany({
      data: customers.map((row) => ({
        id: row.accountId,
        tenantId,
        accountId: row.accountNumber,
        customerId: row.id,
        dailyContribution: row.dailyContribution,
        status: "active",
        branchId: row.branchId,
        openingDate: cycleStart,
        openedVia: "office",
        openedById: adminA.id,
      })),
    });
    await tx.susuCycle.createMany({
      data: customers.map((row) => ({
        id: row.cycleId,
        tenantId,
        accountId: row.accountId,
        cycleNumber: 1,
        startDate: cycleStart,
        endDate: cycleEnd,
        dailyContribution: row.dailyContribution,
        status: "active",
      })),
    });
    await tx.collectorCustomerAssignment.createMany({
      data: customers.map((row) => ({
        id: tenantId + "-assignment-" + row.customerId,
        tenantId,
        collectorId: row.collectorId,
        customerId: row.id,
        accountId: row.accountId,
        active: true,
        activeAccountKey: row.accountId,
        assignedById: adminA.id,
        assignedAt: cycleStart,
      })),
    });
    await tx.contribution.createMany({
      data: contributions.map((row) => ({
        id: row.id,
        tenantId,
        branchId: row.branchId,
        accountId: row.accountId,
        cycleId: row.cycleId,
        amount: row.amount,
        collectionDate: row.collectionDate,
        channel: row.channel,
        collectorId: row.collectorId,
        recordedById: adminA.id,
        recordedByName: adminA.name,
        referenceId: row.referenceId,
        reversedAt: reversedOriginals.has(row.referenceId) ? day(row.collectionDate, 1) : null,
        notes: reversedOriginals.has(row.referenceId) ? "Demonstration reversal: recorded twice at the office." : null,
      })),
    });
    if (reversals.length > 0) {
      await tx.contribution.createMany({
        data: reversals.map((row) => ({
          id: row.id,
          tenantId,
          branchId: row.branchId,
          accountId: row.accountId,
          cycleId: row.cycleId,
          amount: row.amount,
          collectionDate: row.collectionDate,
          channel: row.channel,
          recordedById: adminA.id,
          recordedByName: adminA.name,
          referenceId: row.referenceId,
          reversalOfId: row.reversalOfId,
          notes: "Demonstration reversal: recorded twice at the office.",
        })),
      });
    }
    await tx.withdrawal.createMany({
      data: withdrawals.map((row) => ({
        id: row.id,
        tenantId,
        branchId: row.branchId,
        accountId: row.accountId,
        cycleId: row.cycleId,
        requestedAmount: row.requestedAmount,
        commissionAmount: row.commissionAmount,
        netAmount: row.netAmount,
        remainingBalance: row.remainingBalance,
        status: row.status,
        referenceId: row.referenceId,
        authorizedById: adminA.id,
        notes: row.status === "rejected" ? "Demonstration: requested outside the agreed notice period." : null,
        createdAt: row.createdAt,
      })),
    });
    if (commissions.length > 0) {
      await tx.commission.createMany({
        data: commissions.map((row) => ({
          id: row.id,
          tenantId,
          accountId: row.accountId,
          cycleId: row.cycleId,
          amount: row.amount,
          basis: "one_day_contribution",
          triggeredBy: "first_withdrawal",
          recordedById: adminA.id,
          createdAt: row.createdAt,
        })),
      });
    }
    await tx.collectorRemittance.createMany({
      data: selectedRemittances.map((row) => ({
        id: row.id,
        tenantId,
        branchId: row.branchId,
        collectorId: row.collectorId,
        expectedAmount: row.expectedAmount,
        remittedAmount: row.remittedAmount,
        variance: row.variance,
        status: row.status,
        method: "cash",
        referenceId: row.referenceId,
        recordedById: adminA.id,
        createdAt: row.createdAt,
      })),
    });
    const links = selectedRemittances.flatMap((row) =>
      row.links.map((link, index) => ({
        id: row.id + "-link-" + index,
        tenantId,
        remittanceId: row.id,
        contributionId: link.contributionId,
        amount: link.amount,
      }))
    );
    if (links.length > 0) await tx.remittanceContribution.createMany({ data: links });
    if (discrepancies.length > 0) {
      await tx.remittanceDiscrepancy.createMany({
        data: discrepancies.map((row) => ({
          id: row.id,
          tenantId,
          remittanceId: row.remittanceId,
          type: row.type,
          expectedAmount: row.expectedAmount,
          declaredAmount: row.declaredAmount,
          receivedAmount: row.receivedAmount,
          variance: row.variance,
          status: row.status,
          reason: "Synthetic demonstration discrepancy: cash declared short.",
          createdAt: row.createdAt,
        })),
      });
    }
    await tx.dailyAccount.createMany({
      data: dailyAccounts.map((row) => ({
        id: row.id,
        tenantId,
        locationId: row.locationId,
        workerId: row.workerId,
        businessDate: row.businessDate,
        openingCash: 0,
        totalCashReceived: row.totalCashReceived,
        totalCashIn: row.totalCashReceived,
        totalCashPaid: 0,
        closingCash: row.closingCash,
        calculatedCashVariance: 0,
        differenceStatus: "balanced",
        status: row.status,
        submittedAt: row.businessDate,
        reviewedAt: row.status === "reviewed" ? day(row.businessDate, 1) : null,
        reviewedBy: row.status === "reviewed" ? adminA.id : null,
        correctedAt: row.revision > 0 ? day(row.businessDate, 2) : null,
        correctedById: row.revision > 0 ? adminA.id : null,
        correctionReason: row.revision > 0 ? "Demonstration correction: debts collected were omitted." : null,
        revisionCount: row.revision,
      })),
    });
    const revisions = dailyAccounts
      .filter((row) => row.revision > 0)
      .map((row) => ({
        id: row.id + "-revision-1",
        tenantId,
        dailyAccountId: row.id,
        version: 1,
        snapshot: JSON.stringify({ totalCashReceived: row.totalCashReceived - 10, closingCash: row.closingCash - 10 }),
        reason: "Demonstration correction: debts collected were omitted.",
        correctedById: adminA.id,
        createdAt: day(row.businessDate, 2),
      }));
    if (revisions.length > 0) await tx.dailyAccountRevision.createMany({ data: revisions });
    if (disputes.length > 0) await tx.customerDispute.createMany({ data: disputes as never });
    if (approvals.length > 0) await tx.financialApproval.createMany({ data: approvals });
    await tx.auditLog.createMany({ data: auditRows as never });
  });

  return readSummary(prisma, plan.profile);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const profileArg = process.argv.find((arg) => arg.startsWith("--profile="));
  const profile = (profileArg?.split("=")[1] ?? "standard") as QaProfile;
  if (!(profile in PLANS)) throw new Error("Unknown profile: " + profile);
  const summary = await runQaGenerator({
    profile,
    apply: args.has("--apply"),
    reset: args.has("--reset"),
  });
  // Only counts, totals and the synthetic tenant identity are printed.
  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
}

const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/demo/generate-qa-data.ts");
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exit(1);
  });
}