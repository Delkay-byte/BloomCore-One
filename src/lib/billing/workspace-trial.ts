/**
 * The 14-day MaaCash workspace trial.
 *
 * A trial is a real, explicit lifecycle for a genuinely new business: it is
 * not a subscription, not an AccountEntitlement and not a payment. It grants
 * the selected published package's normal limits for exactly 14 x 24 hours from
 * the server-recorded activation, and it is converted only by the existing
 * trusted payment fulfilment path.
 *
 * Every identity (tenant, account, package) is resolved server-side from the
 * authenticated session. A browser can choose a package code, nothing else.
 */

import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { createAuditLogTx } from "@/lib/audit";
import { createPlatformAuditLogInTransaction } from "@/lib/platform-audit";

/** Same feature key as the Zeli entitlement module; kept local to avoid a
 *  billing -> entitlement -> tenant -> billing import cycle. */
const ZELI_ANALYTICS_FEATURE = "zeli_analytics";

export const TRIAL_DAYS = 14;
export const TRIAL_DURATION_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const STANDARD_TRIAL_KEY = "standard";
export const TRIAL_BILLING_HREF = "/admin/billing";

export type WorkspaceTrialStatus = "pending" | "active" | "converted" | "expired" | "cancelled";

export interface WorkspaceTrialView {
  id: string;
  tenantId: string;
  planCode: string;
  planName: string;
  status: WorkspaceTrialStatus;
  standard: boolean;
  startedAt: string | null;
  expiresAt: string | null;
  convertedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
}

export interface TrialPlanOption {
  code: string;
  name: string;
  price: number;
  billingInterval: string;
  locationLimit: number | null;
  staffLimit: number | null;
  usageAllowance: number | null;
}

const TRIAL_SELECT = {
  id: true, tenantId: true, planCode: true, status: true, standardKey: true,
  startedAt: true, expiresAt: true, convertedAt: true, cancelledAt: true,
  cancellationReason: true,
  plan: { select: { name: true } },
} as const;

type TrialRow = {
  id: string; tenantId: string; planCode: string; status: string;
  standardKey: string | null; startedAt: Date | null; expiresAt: Date | null;
  convertedAt: Date | null; cancelledAt: Date | null; cancellationReason: string | null;
  plan: { name: string };
};

function toView(row: TrialRow): WorkspaceTrialView {
  return {
    id: row.id,
    tenantId: row.tenantId,
    planCode: row.planCode,
    planName: row.plan.name,
    status: row.status as WorkspaceTrialStatus,
    standard: row.standardKey === STANDARD_TRIAL_KEY,
    startedAt: row.startedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    convertedAt: row.convertedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancellationReason: row.cancellationReason,
  };
}

/** Display a stored UTC instant in the business timezone (Africa/Accra). */
export function formatTrialDateTime(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-GH", {
    timeZone: "Africa/Accra",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).format(date);
}

/** Whole days left, rounded up, never negative. */
export function trialDaysRemaining(expiresAt: Date | string, now: Date = new Date()): number {
  const end = typeof expiresAt === "string" ? new Date(expiresAt) : expiresAt;
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
}

/** The live trial that may grant package access, or null. */
export async function activeWorkspaceTrial(
  tenantId: string,
  now: Date = new Date()
): Promise<{
  id: string;
  planId: string;
  planCode: string;
  planName: string;
  expiresAt: Date;
  locationLimit: number | null;
  staffLimit: number | null;
  usageAllowance: number | null;
} | null> {
  if (!tenantId) return null;
  const row = await db.workspaceTrial.findFirst({
    where: {
      tenantId,
      status: "active",
      expiresAt: { gt: now },
      tenant: { status: { in: ["ACTIVE", "PENDING_PAYMENT"] } },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, planId: true, planCode: true, expiresAt: true,
      plan: { select: { name: true, locationLimit: true, staffLimit: true, usageAllowance: true } },
    },
  });
  if (!row || !row.expiresAt) return null;
  return {
    id: row.id,
    planId: row.planId,
    planCode: row.planCode,
    planName: row.plan.name,
    expiresAt: row.expiresAt,
    locationLimit: row.plan.locationLimit,
    staffLimit: row.plan.staffLimit,
    usageAllowance: row.plan.usageAllowance,
  };
}

/** Published, non-add-on packages that a trial may select. */
export async function trialPlanOptions(): Promise<TrialPlanOption[]> {
  const rows = await db.zeliPlan.findMany({
    where: { status: "active", addonKey: null },
    orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
    select: {
      code: true, name: true, price: true, billingInterval: true,
      locationLimit: true, staffLimit: true, usageAllowance: true,
    },
  });
  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    price: Number(row.price),
    billingInterval: row.billingInterval,
    locationLimit: row.locationLimit,
    staffLimit: row.staffLimit,
    usageAllowance: row.usageAllowance,
  }));
}

export interface WorkspaceTrialOverview {
  status: "none" | WorkspaceTrialStatus;
  trial: WorkspaceTrialView | null;
  eligible: boolean;
  eligibilityReason: string | null;
  plans: TrialPlanOption[];
  defaultPlanCode: string | null;
  daysRemaining: number | null;
  expiresAtLabel: string | null;
}

/**
 * Read-only trial state for the authenticated administrator.
 *
 * Eligibility is intentionally strict: a business that has ever had a paid
 * subscription or a trial is not eligible again through the ordinary path.
 * Tenant creation is a platform operation, so recreating a workspace is not a
 * self-service way to farm trials.
 */
export async function getWorkspaceTrialOverview(
  tenantId: string,
  userId: string,
  now: Date = new Date()
): Promise<WorkspaceTrialOverview> {
  const [user, tenant, latest, subscriptionCount, trialCount, plans] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, role: true, status: true, emailVerified: true },
    }),
    db.businessTenant.findUnique({ where: { id: tenantId }, select: { status: true, primaryAdminUserId: true } }),
    db.workspaceTrial.findFirst({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      select: TRIAL_SELECT,
    }),
    db.zeliSubscription.count({ where: { tenantId } }),
    db.workspaceTrial.count({ where: { tenantId } }),
    trialPlanOptions(),
  ]);

  const trial = latest ? toView(latest) : null;
  const active = trial?.status === "active" && latest?.expiresAt && latest.expiresAt.getTime() > now.getTime();
  let status: WorkspaceTrialOverview["status"] = active ? "active" : trial?.status ?? "none";
  // The scheduler may not have marked a lapsed row yet. The UI and the access
  // resolver must never present it as live.
  if (status === "active" && !active) status = "expired";
  let eligible = false;
  let eligibilityReason: string | null = null;
  if (!trial && subscriptionCount === 0 && plans.length > 0) {
    if (!user || user.tenantId !== tenantId || user.status !== "active" || user.role !== "admin") {
      eligibilityReason = "Only an active business administrator can start a trial.";
    } else if (!user.emailVerified) {
      eligibilityReason = "Verify your email address before starting a trial.";
    } else if (!tenant || (tenant.status !== "ACTIVE" && tenant.status !== "PENDING_PAYMENT")) {
      eligibilityReason = "This workspace is not open for a trial.";
    } else if (tenant.primaryAdminUserId !== user.id) {
      eligibilityReason = "Only the business owner can start the trial.";
    } else {
      eligible = true;
    }
  } else if (trial) {
    eligibilityReason = "This business has already used its trial.";
  } else if (subscriptionCount > 0) {
    eligibilityReason = "This business already has a subscription history.";
  } else if (plans.length === 0) {
    eligibilityReason = "No package is available for a trial right now.";
  }

  const defaultPlan =
    plans.find((plan) => /starter/i.test(plan.name)) ??
    plans.find((plan) => /starter/i.test(plan.code)) ??
    plans[0] ?? null;

  return {
    status,
    trial,
    eligible,
    eligibilityReason,
    plans,
    defaultPlanCode: defaultPlan?.code ?? null,
    daysRemaining: latest?.expiresAt ? trialDaysRemaining(latest.expiresAt, now) : null,
    expiresAtLabel: latest?.expiresAt ? formatTrialDateTime(latest.expiresAt) : null,
  };
}

export type StartTrialResult =
  | { ok: true; trial: WorkspaceTrialView }
  | { ok: false; error: string; code?: "already_used" | "not_eligible" | "invalid_plan" };

/**
 * Activate the one ordinary trial. Must be called with session-derived ids.
 *
 * The unique (tenantId, standardKey) index is the concurrency guard: two
 * simultaneous requests cannot both create an ordinary trial. Timestamps are
 * always generated here, never accepted from a caller or a browser.
 */
export async function startWorkspaceTrial(input: {
  tenantId: string;
  userId: string;
  planCode: string;
  now?: Date;
}): Promise<StartTrialResult> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + TRIAL_DURATION_MS);
  const planCode = input.planCode?.trim() ?? "";

  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { id: true, tenantId: true, role: true, status: true, emailVerified: true, email: true },
      });
      if (!user || user.tenantId !== input.tenantId || user.role !== "admin" || user.status !== "active") {
        return { ok: false as const, error: "Only an active business administrator can start a trial.", code: "not_eligible" as const };
      }
      if (!user.emailVerified) {
        return { ok: false as const, error: "Verify your email address before starting a trial.", code: "not_eligible" as const };
      }
      const tenant = await tx.businessTenant.findUnique({
        where: { id: input.tenantId },
        select: { id: true, name: true, status: true, primaryAdminUserId: true },
      });
      if (!tenant || (tenant.status !== "ACTIVE" && tenant.status !== "PENDING_PAYMENT")) {
        return { ok: false as const, error: "This workspace is not open for a trial.", code: "not_eligible" as const };
      }
      if (tenant.primaryAdminUserId !== user.id) {
        return { ok: false as const, error: "Only the business owner can start the trial.", code: "not_eligible" as const };
      }
      if (await tx.zeliSubscription.count({ where: { tenantId: input.tenantId } })) {
        return { ok: false as const, error: "This business already has a subscription history.", code: "not_eligible" as const };
      }
      if (await tx.workspaceTrial.count({ where: { tenantId: input.tenantId } })) {
        return { ok: false as const, error: "This business has already used its trial.", code: "already_used" as const };
      }
      const plan = await tx.zeliPlan.findFirst({
        where: { code: planCode, status: "active", addonKey: null },
        select: { id: true, code: true, name: true },
      });
      if (!plan) {
        return { ok: false as const, error: "Choose an available package.", code: "invalid_plan" as const };
      }

      const created = await tx.workspaceTrial.create({
        data: {
          tenantId: input.tenantId,
          planId: plan.id,
          planCode: plan.code,
          status: "active",
          standardKey: STANDARD_TRIAL_KEY,
          activatedByUserId: user.id,
          activatedByEmail: user.email,
          startedAt: now,
          expiresAt,
        },
        select: TRIAL_SELECT,
      });

      // Every commercial package includes Zeli. The trial grants it for the
      // trial term only; an existing paid/manual entitlement is never
      // overwritten or shortened.
      const zeli = await tx.zeliEntitlement.findUnique({
        where: { tenantId_featureKey: { tenantId: input.tenantId, featureKey: ZELI_ANALYTICS_FEATURE } },
      });
      if (!zeli) {
        const granted = await tx.zeliEntitlement.create({
          data: {
            tenantId: input.tenantId,
            featureKey: ZELI_ANALYTICS_FEATURE,
            status: "active",
            source: "trial",
            reason: `14-day workspace trial (${plan.code})`,
            startsAt: now,
            expiresAt,
            grantedById: user.id,
            grantedByType: "tenant",
          },
        });
        await tx.zeliEntitlementEvent.create({
          data: {
            entitlementId: granted.id,
            tenantId: input.tenantId,
            featureKey: ZELI_ANALYTICS_FEATURE,
            action: "trial_activated",
            status: "active",
            reason: `14-day workspace trial (${plan.code})`,
            actorId: user.id,
            actorType: "tenant",
            expiresAt,
          },
        });
      }

      await createAuditLogTx(tx, {
        userId: user.id,
        tenantId: input.tenantId,
        action: "workspace.trial_started",
        entityType: "WorkspaceTrial",
        entityId: created.id,
        details: {
          planCode: plan.code,
          startedAt: now.toISOString(),
          expiresAt: expiresAt.toISOString(),
          durationDays: TRIAL_DAYS,
          paymentRequired: false,
          subscriptionCreated: false,
        },
      });

      return { ok: true as const, trial: toView(created) };
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return { ok: false, error: "This business has already used its trial.", code: "already_used" };
    }
    throw error;
  }
}

/**
 * Convert an active trial from the trusted payment transaction.
 *
 * Called only after a provider-verified payment has activated a subscription.
 * A pending or failed payment never reaches this function.
 */
export async function convertWorkspaceTrialTx(
  tx: Pick<Prisma.TransactionClient, "workspaceTrial" | "workspaceTrialReminder">,
  input: { tenantId: string; subscriptionId: string; convertedAt: Date }
): Promise<number> {
  const active = await tx.workspaceTrial.findMany({
    where: { tenantId: input.tenantId, status: "active" },
    select: { id: true },
  });
  if (active.length === 0) return 0;
  const ids = active.map((row) => row.id);
  const updated = await tx.workspaceTrial.updateMany({
    where: { id: { in: ids }, status: "active" },
    data: {
      status: "converted",
      convertedAt: input.convertedAt,
      convertedSubscriptionId: input.subscriptionId,
    },
  });
  await tx.workspaceTrialReminder.updateMany({
    where: { trialId: { in: ids }, status: { in: ["pending", "failed"] } },
    data: { status: "suppressed", lastError: "Trial converted to a paid package." },
  });
  return updated.count;
}

/** Mark a due trial expired and suspend a Zeli entitlement that the trial granted. */
export async function expireWorkspaceTrial(trialId: string, now: Date = new Date()): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const trial = await tx.workspaceTrial.findUnique({
      where: { id: trialId },
      select: { id: true, tenantId: true, status: true, expiresAt: true, activatedByUserId: true },
    });
    if (!trial || trial.status !== "active" || !trial.expiresAt || trial.expiresAt.getTime() > now.getTime()) {
      return false;
    }
    const updated = await tx.workspaceTrial.updateMany({
      where: { id: trial.id, status: "active" },
      data: { status: "expired" },
    });
    if (updated.count === 0) return false;

    const zeli = await tx.zeliEntitlement.findUnique({
      where: { tenantId_featureKey: { tenantId: trial.tenantId, featureKey: ZELI_ANALYTICS_FEATURE } },
      select: { id: true, status: true, source: true, expiresAt: true },
    });
    if (
      zeli && zeli.status === "active" && zeli.source === "trial" &&
      (!zeli.expiresAt || zeli.expiresAt.getTime() <= now.getTime())
    ) {
      await tx.zeliEntitlement.update({
        where: { id: zeli.id },
        data: { status: "suspended", suspendedAt: now, reason: "Workspace trial ended without a paid package." },
      });
      await tx.zeliEntitlementEvent.create({
        data: {
          entitlementId: zeli.id,
          tenantId: trial.tenantId,
          featureKey: ZELI_ANALYTICS_FEATURE,
          action: "trial_expired",
          previousStatus: zeli.status,
          status: "suspended",
          reason: "Workspace trial ended without a paid package.",
          actorType: "system",
          expiresAt: zeli.expiresAt,
        },
      });
    }

    await createAuditLogTx(tx, {
      userId: trial.activatedByUserId ?? "system:trial_expiry",
      tenantId: trial.tenantId,
      action: "workspace.trial_expired",
      entityType: "WorkspaceTrial",
      entityId: trial.id,
      details: { expiredAt: now.toISOString(), paymentRequired: true, dataPreserved: true },
    });
    return true;
  });
}

/**
 * Privileged additional trial.
 *
 * The ordinary trial is one per business. A platform superadmin may grant a
 * bounded additional trial after review; it carries no standardKey, is fully
 * audited in the platform trail, and never changes or fabricates a payment or
 * subscription. This action is not exposed to tenants.
 */
export async function grantExceptionalWorkspaceTrial(input: {
  tenantId: string;
  planCode: string;
  operator: { adminId: string; email: string };
  reason: string;
  days: number;
  now?: Date;
}): Promise<{ ok: true; trialId: string; expiresAt: Date } | { ok: false; error: string }> {
  const now = input.now ?? new Date();
  const reason = input.reason?.trim() ?? "";
  const operatorEmail = input.operator?.email?.trim().toLowerCase() ?? "";
  const operatorId = input.operator?.adminId?.trim() ?? "";
  if (!operatorId || !operatorEmail.includes("@")) return { ok: false, error: "A verified platform superadmin is required." };
  if (reason.length < 10) return { ok: false, error: "A reason of at least 10 characters is required." };
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 30) {
    return { ok: false, error: "An additional trial must last between 1 and 30 days." };
  }
  const expiresAt = new Date(now.getTime() + input.days * 24 * 60 * 60 * 1000);

  return db.$transaction(async (tx) => {
    const tenant = await tx.businessTenant.findUnique({
      where: { id: input.tenantId },
      select: { id: true, code: true, status: true },
    });
    if (!tenant || (tenant.status !== "ACTIVE" && tenant.status !== "PENDING_PAYMENT")) {
      return { ok: false as const, error: "The workspace is not open for a trial." };
    }
    const plan = await tx.zeliPlan.findFirst({
      where: { code: input.planCode, status: "active", addonKey: null },
      select: { id: true, code: true, name: true },
    });
    if (!plan) return { ok: false as const, error: "Choose an available package." };
    const live = await tx.workspaceTrial.findFirst({
      where: { tenantId: tenant.id, status: "active", expiresAt: { gt: now } },
      select: { id: true },
    });
    if (live) return { ok: false as const, error: "This workspace already has a live trial." };

    const created = await tx.workspaceTrial.create({
      data: {
        tenantId: tenant.id,
        planId: plan.id,
        planCode: plan.code,
        status: "active",
        standardKey: null,
        activatedByUserId: null,
        activatedByEmail: operatorEmail,
        startedAt: now,
        expiresAt,
      },
      select: { id: true },
    });
    await createPlatformAuditLogInTransaction(tx, {
      actorId: operatorId,
      actorEmail: operatorEmail,
      action: "workspace.trial_exception_granted",
      tenantId: tenant.id,
      tenantCode: tenant.code,
      entityType: "WorkspaceTrial",
      entityId: created.id,
      reason,
      details: {
        planCode: plan.code,
        days: input.days,
        expiresAt: expiresAt.toISOString(),
        ordinaryTrial: false,
        financialMutation: false,
        subscriptionCreated: false,
      },
    });
    return { ok: true as const, trialId: created.id, expiresAt };
  });
}
