"use server";

/**
 * Quick Transaction — the dashboard's per-customer recording path.
 *
 * This is an entry point, not a second ledger. It does exactly two things:
 *
 *   1. It makes sure today's draft daily account exists for the agent's own
 *      location, in transaction-ledger mode, carrying the previous reviewed
 *      close forward exactly like the full daily report does.
 *   2. It hands the transaction to `recordMomoTransaction`, the same server
 *      action the report uses, so validation, idempotency, the unique business
 *      reference, the audit row and the tenant/worker/location checks are
 *      identical on both paths. There is one writer, one set of rules and one
 *      table of rows.
 *
 * Because the rows hang off the same daily account, the end-of-day report
 * re-derives commission, debts, other income, airtime and expenses from them at
 * submit time. Recording a transaction never submits, finalises or approves a
 * report, and an agent who does not use Quick Transaction keeps the ordinary
 * totals workflow unchanged.
 */

import { db } from "@/lib/db";
import { requireTenantWorker } from "@/lib/tenant";
import { createAuditLogTx } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { ghanaBusinessDate, isLateEntry, parseBusinessDate } from "@/lib/momo-daily-reporting";
import { resolveOpeningCarryForward, ledgerSummaryForAccount } from "@/lib/momo-ledger-service";
import { summariseLedger, type LedgerSummary } from "@/lib/momo-ledger";
import {
  enableLedgerMode,
  getAccountLedgerView,
  recordMomoTransaction,
} from "@/lib/actions/momo-ledger.actions";

/** The only transaction types a customer-facing quick entry may record. */
// A "use server" module may only export async functions, so the type list
// stays local and the exported form is a type.
const QUICK_TRANSACTION_TYPES = ["cash_in", "cash_out", "airtime_sale"] as const;
export type QuickTransactionType = (typeof QUICK_TRANSACTION_TYPES)[number];

export interface QuickTransactionEntryView {
  id: string;
  type: string;
  typeLabel: string;
  network: string;
  networkLabel: string;
  amount: number;
  reference: string;
  occurredAt: string;
  status: string;
}

export interface QuickTransactionDay {
  businessDate: string;
  locationName: string;
  locationCode: string;
  /** Null until the first transaction is saved; the day is created lazily. */
  accountId: string | null;
  accountStatus: string | null;
  ledgerMode: string | null;
  /** True when the panel can accept a new transaction right now. */
  canRecord: boolean;
  /** Plain-English reason the panel is closed, when it is. */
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

/**
 * Read model for the dashboard panel.
 *
 * Everything is resolved from the session: the agent's own location and today's
 * business date. The client cannot ask for another location's day.
 */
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
    select: { id: true, workerId: true, status: true, ledgerMode: true },
  });

  const base: QuickTransactionDay = {
    businessDate,
    locationName: user.location.name,
    locationCode: user.location.code,
    accountId: null,
    accountStatus: null,
    ledgerMode: null,
    canRecord: user.location.status === "active",
    blockedReason:
      user.location.status === "active"
        ? null
        : "This location is not active. Ask your administrator to activate it.",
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
        reference: entry.reference,
        occurredAt: entry.occurredAt,
        status: entry.status,
      })),
  };
}

export interface QuickTransactionInput {
  type: string;
  network?: string;
  amount: number;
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
 * Save one customer transaction onto today's draft day.
 *
 * The day is created inside the same transaction as the first entry, so a
 * failed save never leaves an empty report behind and a saved entry can never
 * exist without its day.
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

  const locationId = user.locationId;
  const businessDate = ghanaBusinessDate();
  const dateObj = parseBusinessDate(businessDate);
  if (!dateObj) return { success: false, error: "Today's business date could not be resolved." };

  let account = await db.dailyAccount.findFirst({
    where: { tenantId: ctx.tenantId, locationId, businessDate: dateObj },
    select: { id: true, workerId: true, status: true, ledgerMode: true },
  });

  if (account) {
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
    if (account.ledgerMode !== "ledger") {
      // A day that already carries manual totals cannot be converted without
      // either double counting or silently discarding those figures. The
      // existing guard refuses that; surface its explanation in plain English.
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
  } else {
    const carry = await resolveOpeningCarryForward({
      tenantId: ctx.tenantId,
      locationId,
      businessDate: dateObj,
    });

    account = await db.$transaction(async (tx) => {
      const created = await tx.dailyAccount.create({
        data: {
          tenantId: ctx.tenantId,
          locationId,
          workerId: ctx.userId,
          businessDate: dateObj,
          status: "draft",
          ledgerMode: "ledger",
          ledgerCutoverAt: new Date(),
          openingCash: carry.openingCash ?? 0,
          openingMomoFloat: carry.openingMomoFloat ?? 0,
          openingBalanceSource: carry.available ? "carried" : "manual",
          carriedFromAccountId: carry.sourceAccountId,
        },
        select: { id: true, workerId: true, status: true, ledgerMode: true },
      });

      await createAuditLogTx(tx, {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        branchId: locationId,
        action: "daily_account.created",
        entityType: "daily_account",
        entityId: created.id,
        details: {
          locationId,
          businessDate,
          origin: "quick_transaction",
          ledgerMode: "ledger",
          openingBalanceSource: carry.available ? "carried" : "manual",
          carriedFromAccountId: carry.sourceAccountId,
          carryReason: carry.reason,
          lateEntry: isLateEntry({ businessDate: dateObj, createdAt: new Date() }),
        },
      });
      return created;
    });
  }

  // One writer for ledger rows. This re-checks the session, the tenant, the
  // account owner, the location, the ledger mode, the business-date window and
  // the idempotency key, and writes the audit row in the same transaction.
  const recorded = await recordMomoTransaction(account.id, {
    type: input.type,
    network: input.network ?? "unassigned",
    amount: input.amount,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    reference: input.reference,
    externalReference: input.externalReference ?? null,
    note: input.note,
    idempotencyKey: input.idempotencyKey,
  });

  if (!recorded.success) return { success: false, error: recorded.error };

  const payload = recorded.data as {
    entry: {
      id: string;
      type: string;
      network: string;
      amount: number;
      reference: string;
      occurredAt: string;
      status: string;
    };
    duplicate: boolean;
  };

  const summary = await ledgerSummaryForAccount(account.id, ctx.tenantId);
  revalidatePath("/worker/dashboard");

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
        reference: payload.entry.reference,
        occurredAt: payload.entry.occurredAt,
        status: payload.entry.status,
      },
    },
  };
}

/**
 * Read-only totals for one day, used by the end-of-day report.
 *
 * The report must not offer a second entry form, but it still needs the figures
 * the recorded transactions imply. This returns them without any mutation.
 */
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

/**
 * Day-level figures on a ledger-backed day: commission, debts collected, other
 * income and expenses.
 *
 * These are not customer transactions, so they are not part of Quick
 * Transaction. They are the agent's own end-of-day figures, and on a
 * ledger-backed day they must still reach the ledger or the accountability
 * total would silently lose them: the report hides the manual commission,
 * debts, other income and expense fields precisely so the same money cannot be
 * counted twice.
 *
 * The safe way to keep both properties is to write them as ordinary, audited
 * ledger rows through the same writer every other entry uses. The report then
 * derives commission, debts, other income and expenses from rows, exactly as it
 * already does — no formula changes, no aggregate column written, and nothing
 * counted twice because there is still one source of truth.
 */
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
  // The writer below re-checks the account owner and the draft/ledger state.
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
