"use server";

/**
 * Agent Transaction History — read-only retrieval of the agent's own saved
 * transactions. The original record is never edited or deleted through this
 * module. Every query is scoped to the verified session's tenant and to the
 * signed-in agent, so one tenant or agent can never read another's records.
 */

import { db } from "@/lib/db";
import { requireTenantWorker } from "@/lib/tenant";
import { normalizeGhanaPhone } from "@/lib/customer-phone";
import { isMomoTransactionType, transactionDefinition } from "@/lib/momo-ledger";

const TYPE_LABEL: Record<string, string> = {
  cash_in: "Cash In",
  cash_out: "Cash Out",
  airtime_sale: "Airtime Sale",
  commission: "Commission",
  debts_collected: "Debt collected",
  other_income: "Other income",
  expense: "Expense",
};

const NETWORK_LABEL: Record<string, string> = {
  mtn: "MTN MoMo",
  telecel: "Telecel Cash",
  at_money: "AT Money",
  other: "Other network",
  unassigned: "Not network-specific",
};

export interface AgentTransactionListItem {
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
  businessDate: string;
  occurredAt: string;
  createdAt: string;
  status: string;
  locationName: string;
}

export interface AgentTransactionDetail extends AgentTransactionListItem {
  note: string | null;
  externalReference: string | null;
  verificationStatus: string;
  recordedByName: string | null;
  recordedById: string;
  locationCode: string;
  correctionReason: string | null;
  reversesTransactionId: string | null;
  correctsTransactionId: string | null;
  linkedHistory: Array<{
    id: string;
    reference: string;
    typeLabel: string;
    amount: number;
    status: string;
    createdAt: string;
    correctsTransactionId: string | null;
    reversesTransactionId: string | null;
  }>;
}

export interface AgentTransactionFilters {
  query?: string;
  type?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
}

function money(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round((parsed + Number.EPSILON) * 100) / 100 : 0;
}

function parseFilterDate(value: string | undefined, edge: "start" | "end"): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${edge === "start" ? "00:00:00.000" : "23:59:59.999"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function requireHistoryWorker() {
  const ctx = await requireTenantWorker();
  const user = await db.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: { id: true, locationId: true, fullName: true },
  });
  return { ctx, user };
}

function listView(row: {
  id: string;
  type: string;
  network: string;
  amount: unknown;
  commissionAmount: unknown;
  customerPhone: string | null;
  customerPhoneRaw: string | null;
  recipientName: string | null;
  reference: string;
  businessDate: Date;
  occurredAt: Date;
  createdAt: Date;
  status: string;
  location?: { name: string } | null;
}): AgentTransactionListItem {
  return {
    id: row.id,
    type: row.type,
    typeLabel:
      TYPE_LABEL[row.type] ?? (isMomoTransactionType(row.type) ? transactionDefinition(row.type).shortLabel : row.type),
    network: row.network,
    networkLabel: NETWORK_LABEL[row.network] ?? row.network,
    amount: money(row.amount),
    commissionAmount: money(row.commissionAmount),
    customerPhone: row.customerPhone ?? null,
    customerPhoneRaw: row.customerPhoneRaw ?? null,
    recipientName: row.recipientName ?? null,
    reference: row.reference,
    businessDate: row.businessDate.toISOString().slice(0, 10),
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    status: row.status,
    locationName: row.location?.name ?? "",
  };
}

export async function listMyTransactions(
  filters: AgentTransactionFilters = {}
): Promise<{ transactions: AgentTransactionListItem[]; total: number; truncated: boolean } | null> {
  const { ctx, user } = await requireHistoryWorker();
  if (!user) return null;

  const where: Record<string, unknown> = {
    tenantId: ctx.tenantId,
    workerId: ctx.userId,
  };

  const allowedTypes = ["cash_in", "cash_out", "airtime_sale"];
  if (filters.type && allowedTypes.includes(filters.type)) where.type = filters.type;

  const from = parseFilterDate(filters.fromDate, "start");
  const to = parseFilterDate(filters.toDate, "end");
  if (from || to) {
    where.businessDate = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    };
  }

  const query = filters.query?.trim() ?? "";
  if (query) {
    const or: Array<Record<string, unknown>> = [
      { reference: { contains: query } },
    ];
    const phone = normalizeGhanaPhone(query);
    if (phone.ok) {
      or.push({ customerPhone: phone.phone });
      or.push({ customerPhoneRaw: query });
    } else {
      // Partial search on a phone or raw text. SQLite is case-sensitive for
      // `contains` in some builds, so reference search also adds upper/lower.
      or.push({ customerPhoneRaw: { contains: query } });
      or.push({ customerPhone: { contains: query } });
    }
    or.push({ reference: { contains: query.toUpperCase() } });
    or.push({ reference: { contains: query.toLowerCase() } });
    // Recipient name search (Cash In records). Both cases are added because
    // SQLite `contains` is case-sensitive in some builds.
    or.push({ recipientName: { contains: query } });
    or.push({ recipientName: { contains: query.toUpperCase() } });
    or.push({ recipientName: { contains: query.toLowerCase() } });
    where.OR = or;
  }

  const limit = Math.min(100, Math.max(10, filters.limit ?? 50));
  const [rows, total] = await Promise.all([
    db.momoTransaction.findMany({
      where: where as never,
      include: { location: { select: { name: true } } },
      orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
      take: limit,
    }),
    db.momoTransaction.count({ where: where as never }),
  ]);

  return {
    transactions: rows.map(listView),
    total,
    truncated: total > rows.length,
  };
}

export async function getMyTransactionDetail(
  transactionId: string
): Promise<AgentTransactionDetail | null> {
  const { ctx, user } = await requireHistoryWorker();
  if (!user || !transactionId) return null;

  // Scoped to this agent and this tenant: another agent or tenant gets null.
  const row = await db.momoTransaction.findFirst({
    where: { id: transactionId, tenantId: ctx.tenantId, workerId: ctx.userId },
    include: {
      location: { select: { name: true, code: true } },
      worker: { select: { fullName: true } },
    },
  });
  if (!row) return null;

  const linked = await db.momoTransaction.findMany({
    where: {
      tenantId: ctx.tenantId,
      OR: [
        { id: row.id },
        { correctsTransactionId: row.correctsTransactionId ?? row.id },
        { reversesTransactionId: row.id },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      reference: true,
      type: true,
      amount: true,
      status: true,
      createdAt: true,
      correctsTransactionId: true,
      reversesTransactionId: true,
    },
  });

  return {
    ...listView(row),
    note: row.note,
    externalReference: row.externalReference,
    verificationStatus: row.verificationStatus,
    recordedByName: row.worker?.fullName ?? null,
    recordedById: row.recordedById,
    locationCode: row.location?.code ?? "",
    correctionReason: row.correctionReason,
    reversesTransactionId: row.reversesTransactionId,
    correctsTransactionId: row.correctsTransactionId,
    linkedHistory: linked.map((entry) => ({
      id: entry.id,
      reference: entry.reference,
      typeLabel: TYPE_LABEL[entry.type] ?? entry.type,
      amount: money(entry.amount),
      status: entry.status,
      createdAt: entry.createdAt.toISOString(),
      correctsTransactionId: entry.correctsTransactionId,
      reversesTransactionId: entry.reversesTransactionId,
    })),
  };
}
