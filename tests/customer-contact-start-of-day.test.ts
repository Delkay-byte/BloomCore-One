/**
 * Customer contact, immutable transaction history, Start Business Day,
 * commission integrity and mixed End-of-Day reconciliation.
 *
 * Real server actions, real SQLite database, synthetic data only.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { prisma, cleanDatabase, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({ mockCookieStore: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookieStore.has(name) ? { name, value: mockCookieStore.get(name)! } : undefined,
    set: (name: string, value: string) => mockCookieStore.set(name, value),
    delete: (name: string) => mockCookieStore.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { normalizeGhanaPhone, formatPhone } from "@/lib/customer-phone";
import { startBusinessDay, getStartOfDayStatus } from "@/lib/actions/start-of-day.actions";
import {
  getQuickTransactionDay,
  recordQuickTransaction,
} from "@/lib/actions/quick-transaction.actions";
import {
  listMyTransactions,
  getMyTransactionDetail,
  type AgentTransactionDetail,
} from "@/lib/actions/transaction-history.actions";
import { recordMomoTransaction, reverseMomoTransaction } from "@/lib/actions/momo-ledger.actions";
import { saveDailyAccount, submitDailyAccount } from "@/lib/actions/daily-account.actions";
import { ghanaBusinessDate } from "@/lib/momo-daily-reporting";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function setWorkerSession(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-worker-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "Test Worker",
      role: "worker",
      modules: ["momo"],
      module: "momo",
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

let keyCounter = 0;
function key(): string {
  keyCounter += 1;
  return `contact-test-key-${Date.now()}-${keyCounter}`;
}

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "Contact Shop", code: `LOC-CONT${Date.now() % 9999}` },
  });
  const passwordHash = await bcrypt.hash("Test1234!", 4);
  const worker = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `contact-${Date.now()}-${Math.random().toString(36).slice(2)}@test.invalid`,
      fullName: "Contact Worker",
      role: "worker",
      status: "active",
      passwordHash,
      momoEnabled: true,
      locationId: location.id,
    },
  });
  return { tenant, location, worker };
}

function input(overrides: Record<string, unknown> = {}) {
  keyCounter += 1;
  return {
    type: "cash_in",
    network: "mtn",
    customerPhone: "0244123456",
    recipientName: "Ama Mensah",
    amount: 100,
    reference: `QT-CONT-${Date.now()}-${keyCounter}`,
    idempotencyKey: key(),
    ...overrides,
  };
}

async function start(overrides: Record<string, unknown> = {}) {
  const result = await startBusinessDay({
    openingCash: 0,
    openingMomoFloat: 0,
    ...overrides,
  });
  return result;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("customer phone normalization", () => {
  it("accepts common Ghana formats and keeps the original text", () => {
    for (const raw of ["0244123456", "0244 123 456", "+233244123456", "233244123456", "244123456"]) {
      const result = normalizeGhanaPhone(raw);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.phone).toBe("+233244123456");
        expect(result.raw).toBe(raw.trim());
      }
    }
    expect(formatPhone("+233244123456")).toBe("+233 24 412 3456");
  });

  it("rejects missing, short or invented-looking numbers", () => {
    for (const raw of ["", "123", "024412345", "0844123456", "0244-abc-456", "+447700900123"]) {
      expect(normalizeGhanaPhone(raw).ok).toBe(false);
    }
  });
});

describe("Start Business Day", () => {
  it("suggests the previous submitted close and stores confirmed opening amounts", async () => {
    const { tenant, location, worker } = await fixture();
    const yesterday = new Date(new Date(`${ghanaBusinessDate()}T00:00:00.000Z`).getTime() - 86400000);
    await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: worker.id,
        businessDate: yesterday,
        status: "submitted",
        submittedAt: new Date(),
        openingCash: 50,
        openingMomoFloat: 20,
        closingCash: 100,
        closingMomoFloat: 50,
      },
    });
    await setWorkerSession(worker);

    const status = await getStartOfDayStatus();
    expect(status?.state).toBe("not_started");
    expect(status?.previous.available).toBe(true);
    expect(status?.previous.closingCash).toBe(100);
    expect(status?.previous.closingMomoFloat).toBe(50);

    const started = await start({ openingCash: 100, openingMomoFloat: 50 });
    expect(started.success).toBe(true);
    const account = await prisma.dailyAccount.findUniqueOrThrow({
      where: { id: started.data!.accountId },
    });
    expect(Number(account.openingCash)).toBe(100);
    expect(Number(account.openingMomoFloat)).toBe(50);
    expect(account.startOfDayConfirmedAt).not.toBeNull();
    expect(account.startOfDayConfirmedBy).toBe(worker.id);
    expect(account.carriedFromAccountId).not.toBeNull();
  });

  it("requires a reason for a physical cash or e-cash difference and records it", async () => {
    const { tenant, location, worker } = await fixture();
    const yesterday = new Date(new Date(`${ghanaBusinessDate()}T00:00:00.000Z`).getTime() - 86400000);
    await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: worker.id,
        businessDate: yesterday,
        status: "submitted",
        submittedAt: new Date(),
        closingCash: 100,
        closingMomoFloat: 50,
      },
    });
    await setWorkerSession(worker);

    const noReason = await start({ openingCash: 80, openingMomoFloat: 50 });
    expect(noReason.success).toBe(false);
    expect(noReason.error).toMatch(/physical cash/i);

    const noFloatReason = await start({ openingCash: 100, openingMomoFloat: 30 });
    expect(noFloatReason.success).toBe(false);
    expect(noFloatReason.error).toMatch(/E-cash/i);

    const otherTooShort = await start({
      openingCash: 80,
      openingMomoFloat: 50,
      cashReasonCode: "other",
      cashReasonOther: "short",
    });
    expect(otherTooShort.success).toBe(false);

    const ok = await start({
      openingCash: 80,
      openingMomoFloat: 50,
      cashReasonCode: "removed_for_business",
    });
    expect(ok.success).toBe(true);
    const account = await prisma.dailyAccount.findUniqueOrThrow({
      where: { id: ok.data!.accountId },
    });
    expect(Number(account.openingCashPrevious)).toBe(100);
    expect(Number(account.openingCashDifference)).toBe(-20);
    expect(account.openingCashReasonCode).toBe("removed_for_business");
    expect(account.openingCashReason).toBeTruthy();
    expect(account.openingFloatReason).toBeNull();
  });

  it("requires a reason for every non-zero difference, per pocket", async () => {
    const { tenant, location, worker } = await fixture();
    const yesterday = new Date(new Date(`${ghanaBusinessDate()}T00:00:00.000Z`).getTime() - 86400000);
    await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: worker.id,
        businessDate: yesterday,
        status: "submitted",
        submittedAt: new Date(),
        closingCash: 100,
        closingMomoFloat: 50,
      },
    });
    await setWorkerSession(worker);

    // Even a small difference (50 pesewas) needs a reason.
    const smallCash = await start({ openingCash: 99.5, openingMomoFloat: 50 });
    expect(smallCash.success).toBe(false);
    expect(smallCash.error).toMatch(/physical cash/i);

    const smallFloat = await start({ openingCash: 100, openingMomoFloat: 49.5 });
    expect(smallFloat.success).toBe(false);
    expect(smallFloat.error).toMatch(/E-cash/i);

    const both = await start({
      openingCash: 99.5,
      openingMomoFloat: 49.5,
      cashReasonCode: "removed_for_business",
      floatReasonCode: "funds_added_before_opening",
    });
    expect(both.success).toBe(true);
    const account = await prisma.dailyAccount.findUniqueOrThrow({
      where: { id: both.data!.accountId },
    });
    expect(Number(account.openingCashDifference)).toBe(-0.5);
    expect(Number(account.openingFloatDifference)).toBe(-0.5);
    expect(account.openingCashReasonCode).toBe("removed_for_business");
    expect(account.openingFloatReasonCode).toBe("funds_added_before_opening");
  });

  it("prevents duplicate opening records including another agent on the same day", async () => {
    const { tenant, location, worker } = await fixture();
    await setWorkerSession(worker);
    const first = await start();
    expect(first.success).toBe(true);
    const second = await start({ openingCash: 999 });
    expect(second.success).toBe(false);
    expect(second.error).toMatch(/already started/i);

    const colleague = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `opening-colleague-${Date.now()}@test.invalid`,
        fullName: "Colleague",
        role: "worker",
        status: "active",
        passwordHash: await bcrypt.hash("Test1234!", 4),
        momoEnabled: true,
        locationId: location.id,
      },
    });
    await setWorkerSession(colleague);
    const otherAgent = await start({ openingCash: 10 });
    expect(otherAgent.success).toBe(false);
    expect(otherAgent.error).toMatch(/another agent/i);
    expect(await prisma.dailyAccount.count()).toBe(1);
  });

  it("requires a legacy draft to confirm actual opening balances before any new transaction", async () => {
    const { tenant, location, worker } = await fixture();
    const yesterday = new Date(new Date(`${ghanaBusinessDate()}T00:00:00.000Z`).getTime() - 86400000);
    await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: worker.id,
        businessDate: yesterday,
        status: "submitted",
        submittedAt: new Date(),
        closingCash: 25,
        closingMomoFloat: 10,
      },
    });
    const today = new Date(`${ghanaBusinessDate()}T00:00:00.000Z`);
    const legacy = await prisma.dailyAccount.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        workerId: worker.id,
        businessDate: today,
        status: "draft",
        ledgerMode: "ledger",
        openingCash: 20,
        openingMomoFloat: 10,
        totalCashIn: 77,
      },
    });
    await setWorkerSession(worker);

    const status = await getStartOfDayStatus();
    expect(status?.legacyDraft).toBe(true);
    expect(status?.state).toBe("not_started");
    expect(status?.canStart).toBe(true);
    expect(status?.legacyOpeningCash).toBe(20);
    expect(status?.legacyOpeningFloat).toBe(10);
    const quickDay = await getQuickTransactionDay();
    expect(quickDay?.canRecord).toBe(false);
    expect(quickDay?.needsStartOfDay).toBe(true);

    // Direct ledger writer must also refuse before confirmation.
    const direct = await recordMomoTransaction(legacy.id, {
      type: "cash_in",
      network: "mtn",
      recipientName: "Ama Mensah",
      amount: 10,
      occurredAt: new Date().toISOString(),
      reference: `LEGACY-DIRECT-${Date.now()}`,
      idempotencyKey: key(),
    });
    expect(direct.success).toBe(false);
    expect(direct.error).toMatch(/confirm the opening/i);

    const blocked = await recordQuickTransaction(input());
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/confirm your opening/i);

    // Another agent cannot confirm the draft or open this day.
    const colleague = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `legacy-colleague-${Date.now()}@test.invalid`,
        fullName: "Colleague",
        role: "worker",
        status: "active",
        passwordHash: await bcrypt.hash("Test1234!", 4),
        momoEnabled: true,
        locationId: location.id,
      },
    });
    await setWorkerSession(colleague);
    expect((await getStartOfDayStatus())?.canStart).toBe(false);
    expect((await start({ openingCash: 20, openingMomoFloat: 10 })).success).toBe(false);

    await setWorkerSession(worker);
    const confirmed = await start({
      openingCash: 20,
      openingMomoFloat: 10,
      cashReasonCode: "removed_for_business",
    });
    expect(confirmed.success).toBe(true);
    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(Number(stored.openingCash)).toBe(20);
    expect(Number(stored.openingMomoFloat)).toBe(10);
    expect(Number(stored.legacyOpeningCash)).toBe(20);
    expect(Number(stored.legacyOpeningMomoFloat)).toBe(10);
    expect(Number(stored.openingCashPrevious)).toBe(25);
    expect(Number(stored.openingCashDifference)).toBe(-5);
    expect(stored.startOfDaySource).toBe("legacy_draft_confirmation");
    expect(stored.startOfDayConfirmedAt).not.toBeNull();
    expect(Number(stored.totalCashIn)).toBe(77);

    // The same preserved draft now accepts a Quick Transaction.
    const saved = await recordQuickTransaction(input());
    expect(saved.success).toBe(true);
    expect(saved.data!.accountId).toBe(legacy.id);
  });

  it("blocks Quick Transaction until the day is open, then allows phone and commission", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);

    const before = await recordQuickTransaction(input());
    expect(before.success).toBe(false);
    expect(before.error).toMatch(/start your business day/i);

    expect((await start()).success).toBe(true);
    const status = await getQuickTransactionDay();
    expect(status?.canRecord).toBe(true);
    expect(status?.started).toBe(true);

    const saved = await recordQuickTransaction(
      input({ customerPhone: "0244 123 456", commissionAmount: 2.5 })
    );
    expect(saved.success).toBe(true);
    const row = await prisma.momoTransaction.findUniqueOrThrow({
      where: { id: saved.data!.entry.id },
    });
    expect(row.customerPhone).toBe("+233244123456");
    expect(row.customerPhoneRaw).toBe("0244 123 456");
    expect(Number(row.commissionAmount)).toBe(2.5);
    expect(row.reference).toBeTruthy();
  });

  it("requires a valid customer phone for all three transaction types", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await start();
    for (const type of ["cash_in", "cash_out", "airtime_sale"]) {
      const missing = await recordQuickTransaction(input({ type, customerPhone: "" }));
      expect(missing.success).toBe(false);
      expect(missing.error).toMatch(/phone/i);
    }
    const airtime = await recordQuickTransaction(
      input({ type: "airtime_sale", customerPhone: "0501234567", commissionAmount: 1 })
    );
    expect(airtime.success).toBe(true);
    expect(airtime.data!.entry.customerPhone).toBe("+233501234567");
    expect(airtime.data!.entry.commissionAmount).toBe(1);
  });
});

describe("immutable transaction history", () => {
  it("lists, searches and opens only the signed-in agent's transactions", async () => {
    const { tenant, location, worker } = await fixture();
    await setWorkerSession(worker);
    await start();
    const saved = await recordQuickTransaction(
      input({ customerPhone: "+233244123456", commissionAmount: 4, note: "Paid school fees" })
    );
    expect(saved.success).toBe(true);
    const ref = saved.data!.entry.reference;

    const byPhone = await listMyTransactions({ query: "0244123456" });
    expect(byPhone?.transactions).toHaveLength(1);
    expect(byPhone?.transactions[0].customerPhone).toBe("+233244123456");
    const byRef = await listMyTransactions({ query: ref });
    expect(byRef?.transactions).toHaveLength(1);
    const byType = await listMyTransactions({ type: "cash_out" });
    expect(byType?.transactions).toHaveLength(0);

    const detail = (await getMyTransactionDetail(saved.data!.entry.id)) as AgentTransactionDetail;
    expect(detail).not.toBeNull();
    expect(detail.customerPhone).toBe("+233244123456");
    expect(detail.amount).toBe(100);
    expect(detail.commissionAmount).toBe(4);
    expect(detail.note).toBe("Paid school fees");
    expect(detail.recordedByName).toBe("Contact Worker");
    expect(detail.locationName).toBe("Contact Shop");

    // Another agent, even in the same tenant and location, cannot read it.
    const colleague = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `colleague-${Date.now()}@test.invalid`,
        fullName: "Colleague",
        role: "worker",
        status: "active",
        passwordHash: await bcrypt.hash("Test1234!", 4),
        momoEnabled: true,
        locationId: location.id,
      },
    });
    await setWorkerSession(colleague);
    expect((await listMyTransactions())?.transactions).toHaveLength(0);
    expect(await getMyTransactionDetail(saved.data!.entry.id)).toBeNull();

    // No update or delete action is exported from the history module.
    const historyModule = await import("@/lib/actions/transaction-history.actions");
    expect(Object.keys(historyModule).some((name) => /update|edit|delete|remove/i.test(name))).toBe(
      false
    );
  });

  it("rejects direct mutation attempts and keeps the original row intact", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await start();
    const saved = await recordQuickTransaction(input({ commissionAmount: 3 }));
    expect(saved.success).toBe(true);
    const originalId = saved.data!.entry.id;
    const before = await prisma.momoTransaction.findUniqueOrThrow({ where: { id: originalId } });

    // The only correction path needs a meaningful reason and never edits the original.
    const shortReason = await reverseMomoTransaction({ transactionId: originalId, reason: "wrong" });
    expect(shortReason.success).toBe(false);

    const reversal = await reverseMomoTransaction({
      transactionId: originalId,
      reason: "Wrong amount keyed, customer paid GH50 not GH500",
    });
    expect(reversal.success).toBe(true);
    const after = await prisma.momoTransaction.findUniqueOrThrow({ where: { id: originalId } });
    expect(after.amount).toEqual(before.amount);
    expect(after.customerPhone).toBe(before.customerPhone);
    expect(after.reference).toBe(before.reference);
    expect(after.commissionAmount).toEqual(before.commissionAmount);
    expect(after.occurredAt).toEqual(before.occurredAt);
    expect(after.status).toBe("reversed");
    const reversalRow = await prisma.momoTransaction.findFirstOrThrow({
      where: { reversesTransactionId: originalId },
    });
    expect(reversalRow.customerPhone).toBe(before.customerPhone);
  });

  it("blocks cross-tenant access", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await start();
    const saved = await recordQuickTransaction(input());
    const otherTenant = await createTestTenant({ momo: true, susu: false, name: "Other" });
    const otherLocation = await prisma.location.create({
      data: { tenantId: otherTenant.id, name: "Other", code: `LOC-OTH${Date.now() % 9999}` },
    });
    const otherWorker = await prisma.user.create({
      data: {
        tenantId: otherTenant.id,
        email: `other-${Date.now()}@test.invalid`,
        fullName: "Other Worker",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
        locationId: otherLocation.id,
      },
    });
    await setWorkerSession(otherWorker);
    expect(await getMyTransactionDetail(saved.data!.entry.id)).toBeNull();
    expect((await listMyTransactions())?.transactions).toHaveLength(0);
  });
});

describe("commission and mixed End-of-Day", () => {
  it("supports aggregate-only End-of-Day after Start Business Day", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    const started = await start({ openingCash: 100, openingMomoFloat: 50 });
    expect(started.success).toBe(true);
    const accountId = started.data!.accountId;

    const form = new FormData();
    form.set("openingCash", "100");
    form.set("openingMomoFloat", "50");
    form.set("closingCash", "160");
    form.set("closingMomoFloat", "50");
    form.set("additionalCommission", "60");
    form.set("manualCashIn", "40");
    form.set("manualCashOut", "10");
    form.set("manualAirtimeSale", "5");
    form.set("debtsCollected", "0");
    form.set("expenses", "[]");

    const saved = await saveDailyAccount(accountId, form);
    expect(saved.success).toBe(true);
    const submitted = await submitDailyAccount(accountId);
    expect(submitted.success).toBe(true);
    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(stored.commission)).toBe(60);
    expect(Number(stored.totalCashIn)).toBe(40);
    expect(Number(stored.totalCashOut)).toBe(10);
    expect(Number(stored.totalAirtimeSold)).toBe(5);
    expect(Number(stored.calculatedDifference)).toBe(0);
    expect(Number(await prisma.momoTransaction.count({ where: { dailyAccountId: accountId } }))).toBe(0);
  });

  it("adds transaction commission and additional commission without double counting in mixed mode", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    const started = await start();
    const accountId = started.data!.accountId;

    const quick = await recordQuickTransaction(
      input({ amount: 100, customerPhone: "0244123456", commissionAmount: 3 })
    );
    expect(quick.success).toBe(true);

    const form = new FormData();
    form.set("openingCash", "0");
    form.set("openingMomoFloat", "0");
    form.set("closingCash", "8");
    form.set("closingMomoFloat", "0");
    form.set("additionalCommission", "5");
    form.set("manualCashIn", "50");
    form.set("manualCashOut", "0");
    form.set("manualAirtimeSale", "0");
    form.set("debtsCollected", "0");
    form.set("expenses", "[]");

    expect((await saveDailyAccount(accountId, form)).success).toBe(true);
    const storedBefore = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    // 100 recorded individually + 50 remaining manual = 150 total cash in.
    expect(Number(storedBefore.totalCashIn)).toBe(150);
    // 3 transaction commission + 5 additional = 8 total commission.
    expect(Number(storedBefore.commission)).toBe(8);
    expect(Number(storedBefore.additionalCommission)).toBe(5);
    expect(Number(storedBefore.calculatedDifference)).toBe(0);

    expect((await submitDailyAccount(accountId)).success).toBe(true);
    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(stored.commission)).toBe(8);
    expect(Number(stored.totalCashIn)).toBe(150);
    expect(stored.differenceStatus.startsWith("balanced")).toBe(true);
  });
});
