"use server";

/**
 * Quick Transaction — the dashboard's per-customer recording path.
 *
 * The business day must be opened first with Start Business Day. Quick
 * Transaction never creates a day lazily and never submits one. It hands the
 * transaction to `recordMomoTransaction`, the same server action the report
 * uses, so validation, idempotency, unique reference, the audit row and the
 * tenant/worker/location checks are identical on both paths.
 *
 * Original saved rows are never edited or deleted here. A correction is a new,
 * explicitly authorised and audited reversal/correction record linked to the
 * original, which stays intact.
 */

import { db } from "@/lib/db";
import { requireTenantWorker } from "@/lib/tenant";
import { revalidatePath } from "next/cache";
import { ghanaBusinessDate, parseBusinessDate } from "@/lib/momo-daily-reporting";
import { normalizeGhanaPhone } from "@/lib/customer-phone";
import { normalizeRecipientName, requiresRecipientName } from "@/lib/recipient-name";
import { ledgerSummaryForAccount } from "@/lib/momo-ledger-service";
import { summariseLedger, type LedgerSummary } from "@/lib/momo-ledger";
import {
  enableLedgerMode,
  getAccountLedgerView,
  recordMomoTransaction,
} from "@/lib/actions/momo-ledger.actions";

const QUICK_TRANSACTION_TYPES = ["cash_in", "cash_out", "airtime_sale"] as const;
export type QuickTransactionType = (typeof QUICK_TRANSACTION_TYPES)[number];

export interface QuickTransactionEntryView {
  id: string;
  type: string;
  typeLabel: string;
  network: string;
  networkLabel: string;
  amount: number;
  commissionAmount: number;
  customerPhone: string | null;
  customerPhoneRaw: string | null;
  recipientName: string | null;
  reference: string;
  occurredAt: string;
  status: string;
}

export interface QuickTransactionDay {
  businessDate: string;
  locationName: string;
  locationCode: string;
  accountId: string | null;
  accountStatus: string | null;
  ledgerMode: string | null;
  /** True when today's business day has been confirmed open. */
  started: boolean;
  /** True when the agent must complete or confirm Start Business Day first. */
  needsStartOfDay: boolean;
  canRecord: boolean;
  blockedReason: string | null;
  summary: LedgerSummary | null;
  recent: QuickTransactionEntryView[];
}

const TYPE_LABEL: Record<string, string> = {
  cash_in: "Cash In",
  cash_out: "Cash Out",
  airtime_sale: "Airtime Sale",
};

const NETWORK_LABEL: Record<string, string> = {
  mtn: "MTN MoMo",
  telecel: "Telecel Cash",
  at_money: "AT Money",
  other: "Other network",
  unassigned: "No network",
};

async function requireAgentLocation() {
  const ctx = await requireTenantWorker();
  const user = await db.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: {
      locationId: true,
      location: { select: { name: true, code: true, status: true } },
    },
  });
  return { ctx, user };
}

export async function getQuickTransactionDay(): Promise<QuickTransactionDay | null> {
  const { ctx, user } = await requireAgentLocation();
  if (!user?.locationId || !user.location) return null;

  const businessDate = ghanaBusinessDate();
  const dateObj = parseBusinessDate(businessDate);
  if (!dateObj) return null;

  const account = await db.dailyAccount.findFirst({
    where: {
      tenantId: ctx.tenantId,
      locationId: user.locationId,
      businessDate: dateObj,
    },
    select: {
      id: true,
      workerId: true,
      status: true,
      ledgerMode: true,
      startOfDayConfirmedAt: true,
    },
  });

  const active = user.location.status === "active";
  const confirmed = Boolean(account?.startOfDayConfirmedAt);
  const base: QuickTransactionDay = {
    businessDate,
    locationName: user.location.name,
    locationCode: user.location.code,
    accountId: null,
    accountStatus: null,
    ledgerMode: null,
    started: confirmed,
    needsStartOfDay: !confirmed,
    canRecord: false,
    blockedReason: !active
      ? "This location is not active. Ask your administrator to activate it."
      : !account
        ? "Start your business day first. Record your opening physical cash and E-cash, then record customer transactions."
        : !account.startOfDayConfirmedAt
          ? "Confirm your opening physical cash and E-cash to start the business day before recording customer transactions."
          : null,
    summary: null,
    recent: [],
  };

  if (!account) return base;

  if (account.workerId !== ctx.userId) {
    return {
      ...base,
      accountId: account.id,
      accountStatus: account.status,
      ledgerMode: account.ledgerMode,
      canRecord: false,
      blockedReason:
        "Today's report for this location was opened by another agent. Record your transactions on your own day, or ask your administrator.",
    };
  }
  if (account.status !== "draft") {
    return {
      ...base,
      accountId: account.id,
      accountStatus: account.status,
      ledgerMode: account.ledgerMode,
      canRecord: false,
      blockedReason:
        "Today's report has already been submitted. Ask your administrator to correct it if something is missing.",
    };
  }
  if (!account.startOfDayConfirmedAt) {
    return {
      ...base,
      accountId: account.id,
      accountStatus: account.status,
      ledgerMode: account.ledgerMode,
      started: false,
      needsStartOfDay: true,
      canRecord: false,
      blockedReason:
        "Confirm your opening physical cash and E-cash to start the business day before recording customer transactions.",
    };
  }

  const view = await getAccountLedgerView(account.id);
  return {
    ...base,
    accountId: account.id,
    accountStatus: account.status,
    ledgerMode: account.ledgerMode,
    canRecord: true,
    summary: view?.summary ?? null,
    recent: (view?.entries ?? [])
      .filter((entry) => entry.status === "recorded" && entry.type in TYPE_LABEL)
      .slice(0, 5)
      .map((entry) => ({
        id: entry.id,
        type: entry.type,
        typeLabel: TYPE_LABEL[entry.type] ?? entry.type,
        network: entry.network,
        networkLabel: NETWORK_LABEL[entry.network] ?? entry.network,
        amount: entry.amount,
        commissionAmount: entry.commissionAmount,
        customerPhone: entry.customerPhone,
        customerPhoneRaw: entry.customerPhoneRaw,
        recipientName: entry.recipientName,
        reference: entry.reference,
        occurredAt: entry.occurredAt,
        status: entry.status,
      })),
  };
}

export interface QuickTransactionInput {
  type: string;
  customerPhone: string;
  /** Required for Cash In only. Ignored for Cash Out and Airtime. */
  recipientName?: string;
  network?: string;
  amount: number;
  commissionAmount?: number;
  reference: string;
  occurredAt?: string;
  externalReference?: string | null;
  note?: string;
  idempotencyKey: string;
}

export interface QuickTransactionResult {
  success: boolean;
  error?: string;
  data?: {
    accountId: string;
    entry: QuickTransactionEntryView;
    summary: LedgerSummary;
    duplicate: boolean;
  };
}

/**
 * Save one customer transaction onto today's already-opened draft day.
 *
 * The day is never created here. If the agent has not completed Start Business
 * Day, the action refuses and explains what to do first.
 */
export async function recordQuickTransaction(
  input: QuickTransactionInput
): Promise<QuickTransactionResult> {
  const { ctx, user } = await requireAgentLocation();
  if (!user?.locationId || !user.location) {
    return { success: false, error: "Your account has no location yet. Ask your administrator." };
  }
  if (user.location.status !== "active") {
    return { success: false, error: "This location is not active. Ask your administrator." };
  }
  if (!QUICK_TRANSACTION_TYPES.includes(input.type as QuickTransactionType)) {
    return {
      success: false,
      error: "Choose Cash In, Cash Out or Airtime Sale.",
    };
  }

  // Customer contact number is required for every new Quick Transaction.
  const phone = normalizeGhanaPhone(input.customerPhone);
  if (!phone.ok) {
    return { success: false, error: phone.error };
  }

  // Recipient name is required for Cash In only. Cash Out and Airtime never
  // carry a recipient name.
  let recipientName: string | null = null;
  if (requiresRecipientName(input.type)) {
    const name = normalizeRecipientName(input.recipientName);
    if (!name.ok) {
      return { success: false, error: name.error };
    }
    recipientName = name.name;
  }

  const commissionAmount =
    input.commissionAmount === undefined || input.commissionAmount === null
      ? 0
      : Number(input.commissionAmount);
  if (!Number.isFinite(commissionAmount) || commissionAmount < 0) {
    return { success: false, error: "Commission must be zero or more." };
  }
  if (
    Number.isFinite(commissionAmount) &&
    Math.abs(commissionAmount * 100 - Math.round(commissionAmount * 100)) > 1e-6
  ) {
    return { success: false, error: "Commission must use no more than two decimal places." };
  }

  const locationId = user.locationId;
  const businessDate = ghanaBusinessDate();
  const dateObj = parseBusinessDate(businessDate);
  if (!dateObj) return { success: false, error: "Today's business date could not be resolved." };

  let account = await db.dailyAccount.findFirst({
    where: { tenantId: ctx.tenantId, locationId, businessDate: dateObj },
    select: {
      id: true,
      workerId: true,
      status: true,
      ledgerMode: true,
      startOfDayConfirmedAt: true,
    },
  });

  if (!account) {
    return {
      success: false,
      error:
        "Start your business day first. Record your opening physical cash and E-cash, then record customer transactions.",
    };
  }
  if (account.workerId !== ctx.userId) {
    return {
      success: false,
      error:
        "Today's report for this location belongs to another agent. Ask your administrator to record this transaction.",
    };
  }
  if (account.status !== "draft") {
    return {
      success: false,
      error:
        "Today's report is already submitted. Ask your administrator to correct it instead of adding a transaction.",
    };
  }
  if (!account.startOfDayConfirmedAt) {
    return {
      success: false,
      error:
        "Confirm your opening physical cash and E-cash to start the business day before recording customer transactions.",
    };
  }
  if (account.ledgerMode !== "ledger") {
    const switched = await enableLedgerMode(account.id);
    if (!switched.success) {
      return {
        success: false,
        error:
          switched.error ??
          "This day already has manually entered totals, so individual transactions cannot be added to it.",
      };
    }
    account = { ...account, ledgerMode: "ledger" };
  }

  const recorded = await recordMomoTransaction(account.id, {
    type: input.type,
    network: input.network ?? "unassigned",
    amount: input.amount,
    commissionAmount,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    reference: input.reference,
    externalReference: input.externalReference ?? null,
    note: input.note,
    customerPhone: input.customerPhone,
    recipientName,
    idempotencyKey: input.idempotencyKey,
  });

  if (!recorded.success) return { success: false, error: recorded.error };

  const payload = recorded.data as {
    entry: QuickTransactionEntryView;
    duplicate: boolean;
  };

  const summary = await ledgerSummaryForAccount(account.id, ctx.tenantId);
  revalidatePath("/worker/dashboard");
  revalidatePath("/worker/transactions");

  return {
    success: true,
    data: {
      accountId: account.id,
      duplicate: payload.duplicate,
      summary,
      entry: {
        id: payload.entry.id,
        type: payload.entry.type,
        typeLabel: TYPE_LABEL[payload.entry.type] ?? payload.entry.type,
        network: payload.entry.network,
        networkLabel: NETWORK_LABEL[payload.entry.network] ?? payload.entry.network,
        amount: payload.entry.amount,
        commissionAmount: payload.entry.commissionAmount ?? commissionAmount,
        customerPhone: payload.entry.customerPhone ?? phone.phone,
        customerPhoneRaw: payload.entry.customerPhoneRaw ?? phone.raw,
        recipientName: payload.entry.recipientName ?? recipientName,
        reference: payload.entry.reference,
        occurredAt: payload.entry.occurredAt,
        status: payload.entry.status,
      },
    },
  };
}

export async function getQuickTransactionSummary(accountId: string): Promise<{
  summary: LedgerSummary;
  ledgerMode: string;
  entryCount: number;
} | null> {
  const view = await getAccountLedgerView(accountId);
  if (!view) return null;
  return {
    summary: view.summary ?? summariseLedger([]),
    ledgerMode: view.ledgerMode,
    entryCount: view.summary?.entryCount ?? 0,
  };
}

const DAY_FIGURE_TYPES = [
  "commission",
  "debts_collected",
  "other_income",
  "expense",
] as const;
export type DayFigureType = (typeof DAY_FIGURE_TYPES)[number];

const DAY_FIGURE_TAG: Record<DayFigureType, string> = {
  commission: "COM",
  debts_collected: "DEBT",
  other_income: "INC",
  expense: "EXP",
};

export async function recordDayFigure(input: {
  accountId: string;
  type: string;
  amount: number;
  note?: string;
  idempotencyKey: string;
}): Promise<{ success: boolean; error?: string; data?: { summary: LedgerSummary } }> {
  if (!DAY_FIGURE_TYPES.includes(input.type as DayFigureType)) {
    return { success: false, error: "Choose commission, debt collected, other income or expense." };
  }
  const type = input.type as DayFigureType;

  const ctx = await requireTenantWorker();
  const account = await db.dailyAccount.findFirst({
    where: { id: input.accountId, tenantId: ctx.tenantId },
    select: { id: true, businessDate: true, ledgerMode: true, tenantId: true },
  });
  if (!account) return { success: false, error: "That day could not be found." };

  const stamp = account.businessDate.toISOString().slice(0, 10).replace(/-/g, "").slice(2);
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const reference = `DAY-${stamp}-${DAY_FIGURE_TAG[type]}-${suffix}`;

  const recorded = await recordMomoTransaction(input.accountId, {
    type,
    network: "unassigned",
    amount: input.amount,
    occurredAt: new Date().toISOString(),
    reference,
    note: input.note?.trim() || undefined,
    idempotencyKey: input.idempotencyKey,
  });
  if (!recorded.success) return { success: false, error: recorded.error };

  const summary = await ledgerSummaryForAccount(input.accountId, ctx.tenantId);
  return { success: true, data: { summary } };
}
