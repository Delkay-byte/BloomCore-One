"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requirePlatformPage } from "@/lib/platform-auth";
import {
  createPlatformAuditLog,
  createPlatformAuditLogInTransaction,
  PLATFORM_AUDIT_ACTIONS,
} from "@/lib/platform-audit";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/config";
import {
  addBillingInterval,
  manualPaymentIdempotencyKey,
  normalizeManualPaymentInput,
  periodStartFor,
  OVERRIDE_MAX_GRANTED,
  OVERRIDE_MIN_REASON,
} from "@/lib/billing/manual-payments";

/**
 * Manual (offline) subscription payments — platform side.
 *
 * Only a platform session may call these. A manual payment is an operator
 * record of money that was received outside the payment provider. It is one
 * atomic operation: the payment record, the activated subscription period and
 * the tenant entitlement are written together or not at all.
 *
 * It never calls the provider, never edits a period end on an existing
 * subscription and never invents a payment date or an external reference.
 */

export interface ManualPaymentOptions {
  plans: Array<{
    code: string;
    name: string;
    billingInterval: string;
    billingTerm: "monthly" | "annual";
    price: number;
    locationLimit: number | null;
    staffLimit: number | null;
  }>;
  tenants: Array<{
    tenantId: string;
    code: string;
    name: string;
    status: string;
    activeLocations: number;
    current: {
      subscriptionId: string;
      planCode: string;
      planName: string;
      billingTerm: string;
      status: string;
      periodEnd: string | null;
      locationLimit: number | null;
    } | null;
    pending: {
      subscriptionId: string;
      planCode: string;
      planName: string;
      billingTerm: string;
      createdAt: string;
    } | null;
  }>;
}

export async function getManualPaymentOptions(): Promise<ManualPaymentOptions> {
  await requirePlatformPage();

  const [plans, tenants] = await Promise.all([
    db.zeliPlan.findMany({
      where: { status: "active", addonKey: null },
      orderBy: [{ sortOrder: "asc" }, { code: "asc" }],
      select: {
        code: true,
        name: true,
        billingInterval: true,
        price: true,
        locationLimit: true,
        staffLimit: true,
      },
    }),
    db.businessTenant.findMany({
      where: { status: { in: ["ACTIVE", "PENDING_PAYMENT"] } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        _count: { select: { locations: true } },
        zeliSubscriptions: {
          orderBy: { createdAt: "desc" },
          take: 6,
          select: {
            id: true,
            status: true,
            billingTerm: true,
            periodEnd: true,
            createdAt: true,
            plan: { select: { code: true, name: true, locationLimit: true } },
          },
        },
      },
    }),
  ]);

  return {
    plans: plans.map((plan) => ({
      code: plan.code,
      name: plan.name,
      billingInterval: plan.billingInterval,
      billingTerm: plan.billingInterval === "year" ? "annual" : "monthly",
      price: Number(plan.price),
      locationLimit: plan.locationLimit,
      staffLimit: plan.staffLimit,
    })),
    tenants: tenants.map((tenant) => {
      const live = tenant.zeliSubscriptions.find(
        (row) => row.status === "active" && (!row.periodEnd || row.periodEnd.getTime() > Date.now())
      );
      const pending = tenant.zeliSubscriptions.find(
        (row) => row.status === "pending" || row.status === "pending_payment"
      );
      return {
        tenantId: tenant.id,
        code: tenant.code,
        name: tenant.name,
        status: tenant.status,
        activeLocations: tenant._count.locations,
        current: live
          ? {
              subscriptionId: live.id,
              planCode: live.plan.code,
              planName: live.plan.name,
              billingTerm: live.billingTerm,
              status: live.status,
              periodEnd: live.periodEnd ? live.periodEnd.toISOString() : null,
              locationLimit: live.plan.locationLimit,
            }
          : null,
        pending: pending
          ? {
              subscriptionId: pending.id,
              planCode: pending.plan.code,
              planName: pending.plan.name,
              billingTerm: pending.billingTerm,
              createdAt: pending.createdAt.toISOString(),
            }
          : null,
      };
    }),
  };
}

export interface RecordManualPaymentResult {
  ok: boolean;
  error?: string;
  subscriptionId?: string;
  manualPaymentId?: string;
  periodStart?: string;
  periodEnd?: string;
  overrideGranted?: boolean;
}

export async function recordManualSubscriptionPaymentAction(raw: {
  tenantId?: string;
  tenantCode?: string;
  planCode?: string;
  method?: string;
  paymentDate?: string;
  paymentDateUnknown?: boolean;
  reference?: string;
  referenceUnavailable?: boolean;
  evidence?: string;
  note?: string;
  confirmationBasis?: string;
  reason?: string;
  typedConfirmation?: string;
  requestId?: string;
  override?: {
    grant: boolean;
    grantedLimit?: number;
    scope?: string;
    reason?: string;
  };
}): Promise<RecordManualPaymentResult> {
  const session = await requirePlatformPage();
  const limit = await consumeRateLimit(
    "platform:manual-payment",
    session.adminId,
    RATE_LIMITS.adminSensitive
  );
  if (!limit.allowed) {
    return { ok: false, error: "Too many payment recordings. Please wait and try again." };
  }

  const normalized = normalizeManualPaymentInput(raw);
  if (!normalized.ok || !normalized.value) {
    return { ok: false, error: normalizedMessage(normalized.error) };
  }
  const input = normalized.value;

  const tenant = await db.businessTenant.findUnique({
    where: { id: input.tenantId },
    select: { id: true, code: true, name: true, status: true },
  });
  if (!tenant) return { ok: false, error: "That business does not exist." };
  if (tenant.code.toUpperCase() !== input.tenantCode.toUpperCase()) {
    return { ok: false, error: "The typed business code does not match the selected business." };
  }
  if (tenant.status === "ARCHIVED") {
    return { ok: false, error: "This business is archived. Reactivate it before recording a payment." };
  }

  const plan = await db.zeliPlan.findUnique({
    where: { code: input.planCode },
    select: {
      id: true,
      code: true,
      name: true,
      billingInterval: true,
      price: true,
      currency: true,
      locationLimit: true,
      addonKey: true,
      status: true,
    },
  });
  if (!plan || plan.status !== "active" || plan.addonKey) {
    return { ok: false, error: "That package is not available for a manual subscription payment." };
  }

  const planPrice = Number(plan.price);
  if (!Number.isFinite(planPrice) || planPrice <= 0) {
    return { ok: false, error: "This package has no payable price configured." };
  }
  const amount = planPrice;
  const currency = plan.currency;
  const billingTerm = plan.billingInterval === "year" ? "annual" : "monthly";
  const requestedOverride = raw.override?.grant === true;
  const requestId = typeof raw.requestId === "string" && raw.requestId.trim() ? raw.requestId.trim().slice(0, 80) : randomUUID();

  const now = new Date();

  try {
    const result = await db.$transaction(async (tx) => {
      // Serialise manual activations per business. Without this, two operators
      // (or a double submission carrying different request ids) both read "no
      // live period" under READ COMMITTED and commit overlapping active
      // periods. The lock is transaction-scoped, so it is released on commit or
      // rollback and can never leak; the checks below are then re-read against
      // the winner's committed state. SQLite serialises writers itself.
      if (billingDatabaseIsPostgres()) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`maacash:manual-payment:${tenant.id}`}))`;
      }

      const live = await tx.zeliSubscription.findFirst({
        where: {
          tenantId: tenant.id,
          status: { in: ["active", "grace_period"] },
          periodEnd: { gt: now },
        },
        orderBy: { periodEnd: "desc" },
        select: {
          id: true,
          planId: true,
          billingTerm: true,
          periodEnd: true,
          plan: { select: { code: true, name: true, locationLimit: true } },
        },
      });

      if (live && live.plan.code !== plan.code) {
        throw new ManualPaymentError(
          `${tenant.name} already has a live ${live.plan.name} period ending ${live.periodEnd?.toISOString().slice(0, 10) ?? "—"}. A manual payment cannot start a second package alongside it; renew or end that period first.`
        );
      }

      const duplicate = await tx.manualSubscriptionPayment.findFirst({
        where: {
          tenantId: tenant.id,
          planId: plan.id,
          billingTerm,
          status: "confirmed",
          periodEnd: { gt: now },
        },
        select: { id: true, periodEnd: true },
      });
      if (duplicate) {
        throw new ManualPaymentError(
          `A confirmed manual payment for ${plan.name} already covers this business to ${duplicate.periodEnd.toISOString().slice(0, 10)}.`
        );
      }

      const periodStart = periodStartFor(
        now,
        live ? { planCode: live.plan.code, periodEnd: live.periodEnd } : null,
        plan.code
      );
      const periodEnd = addBillingInterval(periodStart, plan.billingInterval);

      const idempotencyKey = manualPaymentIdempotencyKey({
        tenantId: tenant.id,
        planCode: plan.code,
        billingTerm,
        periodStart,
        requestId,
      });

      const manualPaymentId = randomUUID();
      const providerReference = `manual:${manualPaymentId}`;

      const created = await tx.zeliSubscription.create({
        data: {
          tenantId: tenant.id,
          planId: plan.id,
          status: "active",
          provider: "manual",
          paymentSource: "manual",
          providerReference,
          amount,
          currency,
          billingTerm,
          periodStart,
          periodEnd,
          paidAt: input.paidAt,
          periodGranted: true,
          pendingKey: null,
          cancelAtPeriodEnd: false,
          graceEndsAt: null,
        },
        select: { id: true },
      });

      // Exactly one live period per business: any earlier live row is retired,
      // never deleted. Its own payment record and history stay intact.
      await tx.zeliSubscription.updateMany({
        where: {
          tenantId: tenant.id,
          id: { not: created.id },
          status: { in: ["active", "cancelled"] },
        },
        data: { status: "superseded" },
      });

      await tx.manualSubscriptionPayment.create({
        data: {
          id: manualPaymentId,
          tenantId: tenant.id,
          subscriptionId: created.id,
          planId: plan.id,
          billingTerm,
          amount,
          currency,
          source: "manual",
          method: input.method,
          paymentDateUnknown: input.paymentDateUnknown,
          paidAt: input.paidAt,
          reference: input.reference,
          referenceUnavailable: input.referenceUnavailable,
          evidence: input.evidence,
          note: input.note,
          confirmationBasis: input.confirmationBasis,
          reason: input.reason,
          confirmedById: session.adminId,
          confirmedByEmail: session.email,
          recordedAt: now,
          idempotencyKey,
          status: "confirmed",
          periodStart,
          periodEnd,
        },
      });

      let overrideGranted = false;
      if (requestedOverride) {
        if (plan.locationLimit === null) {
          throw new ManualPaymentError(
            "This package already has no location limit, so it needs no exception."
          );
        }
        const grantedLimit = Number(raw.override?.grantedLimit);
        const overrideReason = typeof raw.override?.reason === "string" ? raw.override.reason.trim() : "";
        const baseLimit = plan.locationLimit ?? 0;
        if (
          !Number.isInteger(grantedLimit) ||
          grantedLimit <= baseLimit ||
          grantedLimit > OVERRIDE_MAX_GRANTED ||
          overrideReason.length < OVERRIDE_MIN_REASON
        ) {
          throw new ManualPaymentError(
            "The location exception needs a whole-number allowance above the package limit and a reason of at least 10 characters."
          );
        }
        await tx.subscriptionEntitlementOverride.create({
          data: {
            tenantId: tenant.id,
            subscriptionId: created.id,
            feature: "locations",
            baseLimit,
            grantedLimit,
            scope:
              typeof raw.override?.scope === "string" && raw.override.scope.trim()
                ? raw.override.scope.trim().slice(0, 200)
                : null,
            reason: overrideReason,
            basis: "owner_authorisation",
            approvedById: session.adminId,
            approvedByEmail: session.email,
            effectiveFrom: periodStart,
            effectiveTo: periodEnd,
            status: "active",
          },
        });
        overrideGranted = true;
      }

      // Paid access is the same entitlement the online payment path grants, so
      // the rest of the product never needs to know how the money arrived.
      const existingEntitlement = await tx.zeliEntitlement.findUnique({
        where: { tenantId_featureKey: { tenantId: tenant.id, featureKey: "zeli_analytics" } },
      });
      // Never shorten an entitlement another valid grant already carries
      // further: the later expiry wins, whatever its source. This is what stops
      // a short manual renewal from cutting off a longer paid period.
      const existingExpiry =
        existingEntitlement?.status === "active" ? existingEntitlement.expiresAt : null;
      const keepExisting = Boolean(
        existingExpiry && existingExpiry.getTime() > periodEnd.getTime()
      );
      const finalExpiry = keepExisting ? existingExpiry! : periodEnd;
      const finalSource = keepExisting ? existingEntitlement!.source : "subscription";

      await tx.zeliEntitlement.upsert({
        where: { tenantId_featureKey: { tenantId: tenant.id, featureKey: "zeli_analytics" } },
        create: {
          tenantId: tenant.id,
          featureKey: "zeli_analytics",
          status: "active",
          source: "subscription",
          reason: `Manual subscription payment ${plan.code} (${providerReference})`,
          startsAt: periodStart,
          expiresAt: finalExpiry,
        },
        update: {
          status: "active",
          source: finalSource,
          reason: `Manual subscription payment ${plan.code} (${providerReference})`,
          expiresAt: finalExpiry,
          suspendedAt: null,
          revokedAt: null,
          revokedById: null,
        },
      });

      // Durable evidence. These writes are inside the transaction on purpose:
      // if the audit store cannot accept them, the payment record, the
      // activated period and the exception are rolled back together, so a
      // successful activation can never exist without its audit trail.
      const auditBase = {
        actorId: session.adminId,
        actorEmail: session.email,
        tenantId: tenant.id,
        tenantCode: tenant.code,
      };
      await createPlatformAuditLogInTransaction(tx, {
        ...auditBase,
        action: PLATFORM_AUDIT_ACTIONS.SUBSCRIPTION_MANUAL_PAYMENT_RECORDED,
        entityType: "manual_subscription_payment",
        entityId: manualPaymentId,
        details: {
          subscriptionId: created.id,
          planCode: plan.code,
          billingTerm,
          amount,
          currency,
          method: input.method,
          paymentDateUnknown: input.paymentDateUnknown,
          paidAt: input.paidAt ? input.paidAt.toISOString() : null,
          referenceUnavailable: input.referenceUnavailable,
          reference: input.reference,
          confirmationBasis: input.confirmationBasis,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
        },
        reason: input.reason,
      });
      await createPlatformAuditLogInTransaction(tx, {
        ...auditBase,
        action: PLATFORM_AUDIT_ACTIONS.SUBSCRIPTION_ACTIVATED,
        entityType: "zeli_subscription",
        entityId: created.id,
        details: {
          planCode: plan.code,
          billingTerm,
          source: "manual",
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
        },
        reason: input.reason,
      });
      if (requestedOverride) {
        await createPlatformAuditLogInTransaction(tx, {
          ...auditBase,
          action: PLATFORM_AUDIT_ACTIONS.SUBSCRIPTION_ENTITLEMENT_OVERRIDE_GRANTED,
          entityType: "subscription_entitlement_override",
          entityId: created.id,
          details: {
            feature: "locations",
            baseLimit: plan.locationLimit,
            grantedLimit: Number(raw.override?.grantedLimit),
            effectiveFrom: periodStart.toISOString(),
            effectiveTo: periodEnd.toISOString(),
          },
          reason: typeof raw.override?.reason === "string" ? raw.override.reason : null,
        });
      }

      return {
        subscriptionId: created.id,
        manualPaymentId,
        periodStart,
        periodEnd,
        overrideGranted,
        tenantName: tenant.name,
        planName: plan.name,
        amount,
        currency,
        billingTerm,
      };
    });

    revalidatePath("/platform/billing");
    revalidatePath(`/platform/tenants/${tenant.id}`);
    revalidatePath("/platform/audit");

    return {
      ok: true,
      subscriptionId: result.subscriptionId,
      manualPaymentId: result.manualPaymentId,
      periodStart: result.periodStart.toISOString(),
      periodEnd: result.periodEnd.toISOString(),
      overrideGranted: result.overrideGranted,
    };
  } catch (error) {
    if (error instanceof ManualPaymentError) {
      return { ok: false, error: error.message };
    }
    const code = (error as { code?: string })?.code;
    if (code === "P2002") {
      return {
        ok: false,
        error: "This exact payment submission was already recorded. Reload the page before retrying.",
      };
    }
    console.error("[PLATFORM] Manual subscription payment failed", error);
    return { ok: false, error: "The manual payment could not be recorded. Nothing was changed." };
  }
}

class ManualPaymentError extends Error {}

/**
 * True when the billing database is PostgreSQL. The advisory lock that
 * serialises manual activations only exists there; SQLite (development and the
 * unit suite) already serialises writers, so no equivalent is needed.
 */
function billingDatabaseIsPostgres(): boolean {
  const url = process.env.DATABASE_URL ?? process.env.PG_DATABASE_URL ?? "";
  return /^postgres(ql)?:\/\//i.test(url);
}

function normalizedMessage(code: string | undefined): string {
  switch (code) {
    case "tenant_required":
      return "Choose a business.";
    case "plan_required":
      return "Choose a package.";
    case "method_invalid":
      return "Choose a valid payment method.";
    case "payment_date_in_future":
      return "Enter a valid past payment date, or mark the date as unavailable.";
    case "confirmation_basis_invalid":
      return "Choose the confirmation basis.";
    case "reason_required":
      return "Record a reason of at least 10 characters.";
    case "confirmation_mismatch":
      return "Type the business code exactly to confirm this activation.";
    case "reference_too_long":
      return "Enter the reference, or mark it as not supplied.";
    default:
      return "Check the payment details and try again.";
  }
}

export interface CancelPendingResult {
  ok: boolean;
  error?: string;
}

/**
 * Retire a stale, unpaid checkout. This never deletes a row and never touches a
 * confirmed payment: only a pending attempt can be cancelled, and the reason is
 * written to both the subscription and the platform audit trail.
 */
export async function cancelPendingSubscriptionAction(raw: {
  subscriptionId?: string;
  tenantCode?: string;
  reason?: string;
  typedConfirmation?: string;
}): Promise<CancelPendingResult> {
  const session = await requirePlatformPage();
  const reason = typeof raw.reason === "string" ? raw.reason.trim() : "";
  if (reason.length < 10) return { ok: false, error: "A reason of at least 10 characters is required." };
  const subscriptionId = typeof raw.subscriptionId === "string" ? raw.subscriptionId : "";
  if (!subscriptionId) return { ok: false, error: "Choose the pending payment to cancel." };

  const subscription = await db.zeliSubscription.findUnique({
    where: { id: subscriptionId },
    select: {
      id: true,
      tenantId: true,
      status: true,
      providerReference: true,
      tenant: { select: { code: true, name: true } },
      plan: { select: { name: true } },
    },
  });
  if (!subscription) return { ok: false, error: "That pending payment does not exist." };
  if (subscription.status !== "pending" && subscription.status !== "pending_payment") {
    return { ok: false, error: "Only a pending payment can be cancelled. Nothing was changed." };
  }
  const typed = typeof raw.typedConfirmation === "string" ? raw.typedConfirmation.trim() : "";
  if (!typed || typed.toUpperCase() !== subscription.tenant.code.toUpperCase()) {
    return { ok: false, error: "Type the business code exactly to confirm the cancellation." };
  }

  const updated = await db.zeliSubscription.updateMany({
    where: { id: subscription.id, status: { in: ["pending", "pending_payment"] } },
    data: {
      status: "cancelled",
      cancelledAt: new Date(),
      failureReason: `Cancelled by platform operator: ${reason}`,
      pendingKey: null,
    },
  });
  if (updated.count === 0) {
    return { ok: false, error: "That payment is no longer pending. Nothing was changed." };
  }

  await createPlatformAuditLog({
    actorId: session.adminId,
    actorEmail: session.email,
    action: PLATFORM_AUDIT_ACTIONS.SUBSCRIPTION_PENDING_CANCELLED,
    tenantId: subscription.tenantId,
    tenantCode: subscription.tenant.code,
    entityType: "zeli_subscription",
    entityId: subscription.id,
    details: {
      planName: subscription.plan.name,
      providerReference: subscription.providerReference,
      previousStatus: subscription.status,
    },
    reason,
  });

  revalidatePath("/platform/billing");
  revalidatePath(`/platform/tenants/${subscription.tenantId}`);
  return { ok: true };
}

export interface TenantSubscriptionSnapshot {
  subscriptions: Array<{
    id: string;
    status: string;
    planCode: string;
    planName: string;
    billingTerm: string;
    amount: number;
    currency: string;
    periodStart: string | null;
    periodEnd: string | null;
    paidAt: string | null;
    paymentSource: string;
    cancelledAt: string | null;
    manual: {
      recordedAt: string;
      confirmationBasis: string;
      method: string | null;
      paymentDateUnknown: boolean;
      referenceUnavailable: boolean;
      reference: string | null;
      confirmedByEmail: string;
      status: string;
      reason: string;
    } | null;
  }>;
  overrides: Array<{
    id: string;
    feature: string;
    baseLimit: number;
    grantedLimit: number;
    effectiveFrom: string;
    effectiveTo: string;
    scope: string | null;
    reason: string;
    approvedByEmail: string;
    status: string;
  }>;
}

/** Read-only subscription and exception summary for one business. */
export async function getTenantSubscriptionSnapshot(
  tenantId: string
): Promise<TenantSubscriptionSnapshot> {
  await requirePlatformPage();
  const [subscriptions, overrides] = await Promise.all([
    db.zeliSubscription.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        status: true,
        billingTerm: true,
        amount: true,
        currency: true,
        periodStart: true,
        periodEnd: true,
        paidAt: true,
        paymentSource: true,
        cancelledAt: true,
        plan: { select: { code: true, name: true } },
        manualPayment: {
          select: {
            recordedAt: true,
            confirmationBasis: true,
            method: true,
            paymentDateUnknown: true,
            referenceUnavailable: true,
            reference: true,
            confirmedByEmail: true,
            status: true,
            reason: true,
          },
        },
      },
    }),
    db.subscriptionEntitlementOverride.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        feature: true,
        baseLimit: true,
        grantedLimit: true,
        effectiveFrom: true,
        effectiveTo: true,
        scope: true,
        reason: true,
        approvedByEmail: true,
        status: true,
      },
    }),
  ]);

  return {
    subscriptions: subscriptions.map((row) => ({
      id: row.id,
      status: row.status,
      planCode: row.plan.code,
      planName: row.plan.name,
      billingTerm: row.billingTerm,
      amount: Number(row.amount),
      currency: row.currency,
      periodStart: row.periodStart?.toISOString() ?? null,
      periodEnd: row.periodEnd?.toISOString() ?? null,
      paidAt: row.paidAt?.toISOString() ?? null,
      paymentSource: row.paymentSource,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      manual: row.manualPayment
        ? {
            recordedAt: row.manualPayment.recordedAt.toISOString(),
            confirmationBasis: row.manualPayment.confirmationBasis,
            method: row.manualPayment.method,
            paymentDateUnknown: row.manualPayment.paymentDateUnknown,
            referenceUnavailable: row.manualPayment.referenceUnavailable,
            reference: row.manualPayment.reference,
            confirmedByEmail: row.manualPayment.confirmedByEmail,
            status: row.manualPayment.status,
            reason: row.manualPayment.reason,
          }
        : null,
    })),
    overrides: overrides.map((row) => ({
      id: row.id,
      feature: row.feature,
      baseLimit: row.baseLimit,
      grantedLimit: row.grantedLimit,
      effectiveFrom: row.effectiveFrom.toISOString(),
      effectiveTo: row.effectiveTo.toISOString(),
      scope: row.scope,
      reason: row.reason,
      approvedByEmail: row.approvedByEmail,
      status: row.status,
    })),
  };
}
