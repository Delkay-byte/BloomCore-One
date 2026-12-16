"use server";

/**
 * Start Business Day — the explicit opening step before operational activity.
 *
 * The previous submitted close is shown as a suggestion. The agent confirms
 * the actual opening physical cash and e-cash. A material difference from the
 * previous close needs a reason per pocket, and the previous report is never
 * changed. Duplicate opening records are prevented by the existing unique
 * (location, businessDate) rule.
 */

import { db } from "@/lib/db";
import { requireTenantWorker } from "@/lib/tenant";
import { createAuditLogTx } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import {
  ghanaBusinessDate,
  isFutureBusinessDate,
  isLateEntry,
  parseBusinessDate,
} from "@/lib/momo-daily-reporting";
import {
  OPENING_REASON_OPTIONS,
  combineOpeningReasons,
  isMaterialOpeningDifference,
  resolveOpeningReason,
} from "@/lib/start-of-day";

const MAX_AMOUNT = 999_999_999.99;

export interface StartOfDayStatus {
  businessDate: string;
  locationName: string;
  locationCode: string;
  state: "not_started" | "open" | "closed";
  accountId: string | null;
  accountStatus: string | null;
  openingCash: number | null;
  openingMomoFloat: number | null;
  confirmedAt: string | null;
  canStart: boolean;
  blockedReason: string | null;
  /** True when today's existing draft was created before Start Business Day. */
  legacyDraft: boolean;
  legacyOpeningCash: number | null;
  legacyOpeningFloat: number | null;
  previous: {
    available: boolean;
    accountId: string | null;
    businessDate: string | null;
    status: string | null;
    closingCash: number;
    closingMomoFloat: number;
  };
  reasons: ReadonlyArray<{ code: string; label: string }>;
}

async function requireAgent() {
  const ctx = await requireTenantWorker();
  const user = await db.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: {
      locationId: true,
      location: { select: { id: true, name: true, code: true, status: true } },
    },
  });
  return { ctx, user };
}

/** Latest earlier submitted/reviewed close for the location. Drafts are ignored. */
export async function findPreviousSubmittedClose(input: {
  tenantId: string;
  locationId: string;
  businessDate: Date;
}) {
  return db.dailyAccount.findFirst({
    where: {
      tenantId: input.tenantId,
      locationId: input.locationId,
      businessDate: { lt: input.businessDate },
      status: { in: ["submitted", "reviewed"] },
    },
    orderBy: { businessDate: "desc" },
    select: {
      id: true,
      businessDate: true,
      status: true,
      closingCash: true,
      closingMomoFloat: true,
    },
  });
}

function money(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round((parsed + Number.EPSILON) * 100) / 100;
}

export async function getStartOfDayStatus(
  businessDateInput?: string
): Promise<StartOfDayStatus | null> {
  const { ctx, user } = await requireAgent();
  if (!user?.locationId || !user.location) return null;

  const businessDate = businessDateInput?.trim() || ghanaBusinessDate();
  const dateObj = parseBusinessDate(businessDate);
  if (!dateObj) return null;

  const [account, previous] = await Promise.all([
    db.dailyAccount.findFirst({
      where: {
        tenantId: ctx.tenantId,
        locationId: user.locationId,
        businessDate: dateObj,
      },
      select: {
        id: true,
        workerId: true,
        status: true,
        openingCash: true,
        openingMomoFloat: true,
        startOfDayConfirmedAt: true,
        startOfDaySource: true,
      },
    }),
    findPreviousSubmittedClose({
      tenantId: ctx.tenantId,
      locationId: user.locationId,
      businessDate: dateObj,
    }),
  ]);

  const active = user.location.status === "active";
  const base: StartOfDayStatus = {
    businessDate,
    locationName: user.location.name,
    locationCode: user.location.code,
    state: "not_started",
    accountId: null,
    accountStatus: null,
    openingCash: null,
    openingMomoFloat: null,
    confirmedAt: null,
    canStart: active,
    blockedReason: active ? null : "This location is not active. Ask your administrator.",
    legacyDraft: false,
    legacyOpeningCash: null,
    legacyOpeningFloat: null,
    previous: {
      available: Boolean(previous),
      accountId: previous?.id ?? null,
      businessDate: previous ? previous.businessDate.toISOString().slice(0, 10) : null,
      status: previous?.status ?? null,
      closingCash: previous ? money(previous.closingCash) : 0,
      closingMomoFloat: previous ? money(previous.closingMomoFloat) : 0,
    },
    reasons: OPENING_REASON_OPTIONS.map((option) => ({
      code: option.code,
      label: option.label,
    })),
  };

  if (!account) return base;

  const closed = account.status !== "draft";
  // A legacy draft was created before Start Business Day. Its data is kept,
  // but no new transaction can use it until the agent confirms the actual
  // opening balances. A submitted legacy day stays closed and is not reopened.
  if (!closed && account.startOfDayConfirmedAt === null) {
    const ownDraft = account.workerId === ctx.userId;
    return {
      ...base,
      state: "not_started",
      accountId: account.id,
      accountStatus: account.status,
      openingCash: null,
      openingMomoFloat: null,
      confirmedAt: null,
      canStart: active && ownDraft,
      blockedReason: !active
        ? "This location is not active. Ask your administrator."
        : !ownDraft
          ? "Another agent already opened this day for your location."
          : null,
      legacyDraft: true,
      legacyOpeningCash: money(account.openingCash),
      legacyOpeningFloat: money(account.openingMomoFloat),
    };
  }

  return {
    ...base,
    state: closed ? "closed" : "open",
    accountId: account.id,
    accountStatus: account.status,
    openingCash: money(account.openingCash),
    openingMomoFloat: money(account.openingMomoFloat),
    confirmedAt: account.startOfDayConfirmedAt?.toISOString() ?? null,
    canStart: false,
    blockedReason: closed
      ? "This business day is already submitted."
      : account.workerId !== ctx.userId
        ? "Another agent already opened this day for your location."
        : null,
  };
}

export interface StartBusinessDayInput {
  businessDate?: string;
  openingCash: number;
  openingMomoFloat: number;
  cashReasonCode?: string | null;
  cashReasonOther?: string | null;
  floatReasonCode?: string | null;
  floatReasonOther?: string | null;
  idempotencyKey?: string;
}

export interface StartBusinessDayResult {
  success: boolean;
  error?: string;
  data?: {
    accountId: string;
    businessDate: string;
    openingCash: number;
    openingMomoFloat: number;
    alreadyOpen: boolean;
  };
}

export async function startBusinessDay(
  input: StartBusinessDayInput
): Promise<StartBusinessDayResult> {
  const { ctx, user } = await requireAgent();
  if (!user?.locationId || !user.location) {
    return { success: false, error: "Your account has no location yet. Ask your administrator." };
  }
  if (user.location.status !== "active") {
    return { success: false, error: "This location is not active. Ask your administrator." };
  }
  const locationId = user.locationId;

  const businessDate = input.businessDate?.trim() || ghanaBusinessDate();
  const dateObj = parseBusinessDate(businessDate);
  if (!dateObj) {
    return { success: false, error: "Enter a valid business date in the form YYYY-MM-DD." };
  }
  if (isFutureBusinessDate(dateObj)) {
    return { success: false, error: "You cannot start a future business day." };
  }
  const openingCash = money(input.openingCash);
  const openingMomoFloat = money(input.openingMomoFloat);
  if (
    !Number.isFinite(input.openingCash) ||
    !Number.isFinite(input.openingMomoFloat) ||
    input.openingCash < 0 ||
    input.openingMomoFloat < 0 ||
    openingCash > MAX_AMOUNT ||
    openingMomoFloat > MAX_AMOUNT
  ) {
    return {
      success: false,
      error: "Enter valid opening amounts of zero or more.",
    };
  }

  const existing = await db.dailyAccount.findFirst({
    where: {
      tenantId: ctx.tenantId,
      locationId,
      businessDate: dateObj,
    },
    select: {
      id: true,
      workerId: true,
      status: true,
      openingCash: true,
      openingMomoFloat: true,
      startOfDayConfirmedAt: true,
    },
  });

  const isConfirmableLegacy =
    existing !== null &&
    existing.status === "draft" &&
    existing.startOfDayConfirmedAt === null &&
    existing.workerId === ctx.userId;

  if (existing && !isConfirmableLegacy) {
    return {
      success: false,
      error:
        existing.status !== "draft"
          ? "This business day is already submitted."
          : existing.workerId === ctx.userId
            ? "Business day already started. Open it from the dashboard."
            : "Another agent already opened this day for your location.",
      data: {
        accountId: existing.id,
        businessDate,
        openingCash: money(existing.openingCash),
        openingMomoFloat: money(existing.openingMomoFloat),
        alreadyOpen: true,
      },
    };
  }

  const legacyExisting = isConfirmableLegacy ? existing : null;

  const previous = await findPreviousSubmittedClose({
    tenantId: ctx.tenantId,
    locationId,
    businessDate: dateObj,
  });
  const prevCash = previous ? money(previous.closingCash) : null;
  const prevFloat = previous ? money(previous.closingMomoFloat) : null;

  const cashMaterial = isMaterialOpeningDifference(openingCash, prevCash);
  const floatMaterial = isMaterialOpeningDifference(openingMomoFloat, prevFloat);

  const cashCheck = resolveOpeningReason({
    code: input.cashReasonCode,
    other: input.cashReasonOther,
    material: cashMaterial,
    pocketLabel: "physical cash",
  });
  if (!cashCheck.ok) return { success: false, error: cashCheck.error };

  const floatCheck = resolveOpeningReason({
    code: input.floatReasonCode,
    other: input.floatReasonOther,
    material: floatMaterial,
    pocketLabel: "E-cash",
  });
  if (!floatCheck.ok) return { success: false, error: floatCheck.error };

  const cashDifference = prevCash === null ? null : money(openingCash - prevCash);
  const floatDifference = prevFloat === null ? null : money(openingMomoFloat - prevFloat);
  const combinedReason = combineOpeningReasons(cashCheck.text, floatCheck.text);
  const confirmedAt = new Date();
  const openingBalanceSource =
    previous && !cashMaterial && !floatMaterial ? "carried" : "manual_adjusted";
  const carriedFromAccountId =
    previous && !cashMaterial && !floatMaterial ? previous.id : null;

  try {
    const created = await db.$transaction(async (tx) => {
      if (legacyExisting) {
        // Confirm the existing legacy draft without discarding its data. The
        // original draft opening values are kept in legacyOpening*. Only the
        // opening confirmation fields and confirmed actual balances change.
        const updated = await tx.dailyAccount.updateMany({
          where: {
            id: legacyExisting.id,
            tenantId: ctx.tenantId,
            locationId,
            workerId: ctx.userId,
            status: "draft",
            startOfDayConfirmedAt: null,
          },
          data: {
            openingCash,
            openingMomoFloat,
            openingBalanceSource,
            carriedFromAccountId,
            openingCashPrevious: prevCash,
            openingFloatPrevious: prevFloat,
            openingCashDifference: cashDifference,
            openingFloatDifference: floatDifference,
            openingCashReasonCode: cashMaterial ? (input.cashReasonCode ?? null) : null,
            openingFloatReasonCode: floatMaterial ? (input.floatReasonCode ?? null) : null,
            openingCashReason: cashCheck.text,
            openingFloatReason: floatCheck.text,
            ...(combinedReason ? { openingAdjustmentReason: combinedReason } : {}),
            startOfDayConfirmedAt: confirmedAt,
            startOfDayConfirmedBy: ctx.userId,
            startOfDaySource: "legacy_draft_confirmation",
            legacyOpeningCash: legacyExisting.openingCash,
            legacyOpeningMomoFloat: legacyExisting.openingMomoFloat,
          },
        });
        if (updated.count !== 1) throw new Error("START_OF_DAY_CONFLICT");

        await createAuditLogTx(tx, {
          userId: ctx.userId,
          tenantId: ctx.tenantId,
          branchId: user.locationId,
          action: "daily_account.start_of_day_confirmed",
          entityType: "dailyAccount",
          entityId: legacyExisting.id,
          details: {
            businessDate,
            legacyDraft: true,
            originalOpeningCash: money(legacyExisting.openingCash),
            originalOpeningFloat: money(legacyExisting.openingMomoFloat),
            previousAccountId: previous?.id ?? null,
            previousBusinessDate: previous?.businessDate.toISOString().slice(0, 10) ?? null,
            previousCash: prevCash,
            previousFloat: prevFloat,
            openingCash,
            openingMomoFloat,
            cashDifference,
            floatDifference,
            cashReasonCode: cashMaterial ? input.cashReasonCode ?? null : null,
            floatReasonCode: floatMaterial ? input.floatReasonCode ?? null : null,
            cashReason: cashCheck.text,
            floatReason: floatCheck.text,
            confirmedAt: confirmedAt.toISOString(),
            confirmedBy: ctx.userId,
            lateEntry: isLateEntry({ businessDate: dateObj, createdAt: confirmedAt }),
          },
        });
        return { id: legacyExisting.id, businessDate: dateObj, legacy: true };
      }

      const account = await tx.dailyAccount.create({
        data: {
          tenantId: ctx.tenantId,
          locationId,
          workerId: ctx.userId,
          businessDate: dateObj,
          status: "draft",
          ledgerMode: "ledger",
          ledgerCutoverAt: confirmedAt,
          openingCash,
          openingMomoFloat,
          openingBalanceSource,
          carriedFromAccountId,
          openingCashPrevious: prevCash,
          openingFloatPrevious: prevFloat,
          openingCashDifference: cashDifference,
          openingFloatDifference: floatDifference,
          openingCashReasonCode: cashMaterial ? (input.cashReasonCode ?? null) : null,
          openingFloatReasonCode: floatMaterial ? (input.floatReasonCode ?? null) : null,
          openingCashReason: cashCheck.text,
          openingFloatReason: floatCheck.text,
          openingAdjustmentReason: combinedReason,
          startOfDayConfirmedAt: confirmedAt,
          startOfDayConfirmedBy: ctx.userId,
          startOfDaySource: "start_of_day",
        },
        select: { id: true, businessDate: true },
      });

      await createAuditLogTx(tx, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        branchId: user.locationId,
        action: "daily_account.start_of_day_confirmed",
        entityType: "dailyAccount",
        entityId: account.id,
        details: {
          businessDate,
          previousAccountId: previous?.id ?? null,
          previousBusinessDate: previous?.businessDate.toISOString().slice(0, 10) ?? null,
          previousCash: prevCash,
          previousFloat: prevFloat,
          openingCash,
          openingMomoFloat,
          cashDifference,
          floatDifference,
          cashReasonCode: cashMaterial ? input.cashReasonCode ?? null : null,
          floatReasonCode: floatMaterial ? input.floatReasonCode ?? null : null,
          cashReason: cashCheck.text,
          floatReason: floatCheck.text,
          confirmedAt: confirmedAt.toISOString(),
          confirmedBy: ctx.userId,
          lateEntry: isLateEntry({ businessDate: dateObj, createdAt: confirmedAt }),
        },
      });
      await createAuditLogTx(tx, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        branchId: user.locationId,
        action: "daily_account.created",
        entityType: "dailyAccount",
        entityId: account.id,
        details: {
          locationId: user.locationId,
          businessDate,
          origin: "start_of_day",
          ledgerMode: "ledger",
          openingBalanceSource,
          carriedFromAccountId,
          lateEntry: isLateEntry({ businessDate: dateObj, createdAt: confirmedAt }),
        },
      });
      return { id: account.id, businessDate: account.businessDate, legacy: false };
    });

    revalidatePath("/worker/dashboard");
    revalidatePath(`/worker/daily/${created.id}`);
    return {
      success: true,
      data: {
        accountId: created.id,
        businessDate,
        openingCash,
        openingMomoFloat,
        alreadyOpen: false,
      },
    };
  } catch (error) {
    if (error instanceof Error && error.message === "START_OF_DAY_CONFLICT") {
      return { success: false, error: "Business day already started. Open it from the dashboard." };
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002"
    ) {
      // A concurrent request won the unique (location, businessDate) race.
      const raced = await db.dailyAccount.findFirst({
        where: { tenantId: ctx.tenantId, locationId, businessDate: dateObj },
        select: {
          id: true,
          openingCash: true,
          openingMomoFloat: true,
          startOfDayConfirmedAt: true,
        },
      });
      return {
        success: false,
        error: "Business day already started. Open it from the dashboard.",
        data: raced
          ? {
              accountId: raced.id,
              businessDate,
              openingCash: money(raced.openingCash),
              openingMomoFloat: money(raced.openingMomoFloat),
              alreadyOpen: true,
            }
          : undefined,
      };
    }
    return { success: false, error: "The business day could not be started. Try again." };
  }
}
