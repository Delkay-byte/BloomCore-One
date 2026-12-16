/**
 * Quick Transaction — behaviour at the server-action boundary.
 *
 * The point of these tests is the seam that matters: a quick entry must land on
 * the same daily account, the same business date and the same ledger the
 * end-of-day report reads, without submitting anything and without being
 * counted twice. Real actions, real SQLite database.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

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

import {
  getQuickTransactionDay,
  recordQuickTransaction,
  recordDayFigure,
} from "@/lib/actions/quick-transaction.actions";
import { recordMomoTransaction } from "@/lib/actions/momo-ledger.actions";
import {
  createDailyAccount,
  saveDailyAccount,
  submitDailyAccount,
} from "@/lib/actions/daily-account.actions";
import { ghanaBusinessDate } from "@/lib/momo-daily-reporting";
import { startBusinessDay } from "@/lib/actions/start-of-day.actions";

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

async function setAdminSession(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-admin-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "Test Admin",
      role: "admin",
      modules: ["momo"],
      module: "admin",
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "Quick Shop", code: "LOC-QUICK1" },
  });
  const passwordHash = await bcrypt.hash("Test1234!", 4);
  const worker = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `quick-${Date.now()}-${Math.random().toString(36).slice(2)}@test.invalid`,
      fullName: "Quick Worker",
      role: "worker",
      status: "active",
      passwordHash,
      momoEnabled: true,
      locationId: location.id,
    },
  });
  const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
  return { tenant, location, worker, admin };
}

let keyCounter = 0;
function key(): string {
  keyCounter += 1;
  return `quick-test-key-${Date.now()}-${keyCounter}`;
}

function baseInput(overrides: Record<string, unknown> = {}) {
  keyCounter += 1;
  return {
    type: "cash_in",
    network: "mtn",
    customerPhone: "0244123456",
    recipientName: "Ama Mensah",
    amount: 100,
    reference: `QT-TEST-${Date.now()}-${keyCounter}`,
    idempotencyKey: key(),
    ...overrides,
  };
}

async function openDay(overrides: { openingCash?: number; openingMomoFloat?: number } = {}) {
  const started = await startBusinessDay({
    openingCash: overrides.openingCash ?? 0,
    openingMomoFloat: overrides.openingMomoFloat ?? 0,
  });
  expect(started.success).toBe(true);
  return started.data!.accountId;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("recording a quick transaction", () => {
  it("creates today's draft day in ledger mode and stores the entry on it", async () => {
    const { tenant, location, worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const result = await recordQuickTransaction(baseInput({ amount: 250 }));
    expect(result.success).toBe(true);
    const data = result.data!;
    expect(data.entry.type).toBe("cash_in");
    expect(data.entry.amount).toBe(250);
    expect(data.duplicate).toBe(false);

    const account = await prisma.dailyAccount.findFirstOrThrow({
      where: { id: data.accountId },
    });
    expect(account.tenantId).toBe(tenant.id);
    expect(account.locationId).toBe(location.id);
    expect(account.workerId).toBe(worker.id);
    expect(account.status).toBe("draft");
    expect(account.ledgerMode).toBe("ledger");
    expect(account.businessDate.toISOString().slice(0, 10)).toBe(ghanaBusinessDate());

    const row = await prisma.momoTransaction.findFirstOrThrow({
      where: { dailyAccountId: account.id },
    });
    expect(row.type).toBe("cash_in");
    expect(row.direction).toBe("neutral");
    expect(row.status).toBe("recorded");
    expect(row.verificationStatus).toBe("operator_recorded");
    expect(row.locationId).toBe(location.id);
    expect(row.workerId).toBe(worker.id);

    // Nothing is submitted by recording a transaction.
    expect(account.submittedAt).toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: "momo.transaction_recorded", entityId: row.id },
    });
    expect(audit).not.toBeNull();
  });

  it("records cash out and airtime sale with the right financial direction", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const cashOut = await recordQuickTransaction(
      baseInput({ type: "cash_out", amount: 80, network: "telecel" })
    );
    expect(cashOut.success).toBe(true);

    const airtime = await recordQuickTransaction(
      baseInput({ type: "airtime_sale", amount: 20, network: "mtn" })
    );
    expect(airtime.success).toBe(true);

    expect(airtime.data!.summary.cashIn).toBe(0);
    expect(airtime.data!.summary.cashOut).toBe(80);
    expect(airtime.data!.summary.airtimeSold).toBe(20);
    // Principal moves value between the two pockets; it is never income.
    expect(airtime.data!.summary.netIncrease).toBe(0);
    // Cash out -80, airtime +20: physical cash falls 60, E-cash rises 60.
    expect(airtime.data!.summary.cashMovement).toBe(-60);
    expect(airtime.data!.summary.floatMovement).toBe(60);
  });

  it("reuses the same day for the next customer instead of creating a second report", async () => {
    const { worker, location } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const first = await recordQuickTransaction(baseInput({ amount: 10 }));
    const second = await recordQuickTransaction(baseInput({ amount: 20 }));
    expect(first.success && second.success).toBe(true);
    expect(second.data!.accountId).toBe(first.data!.accountId);

    expect(
      await prisma.dailyAccount.count({ where: { locationId: location.id } })
    ).toBe(1);
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: first.data!.accountId } })
    ).toBe(2);
  });

  it("treats a retried submission with the same key as a duplicate, not a second entry", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const input = baseInput({ amount: 40 });
    const first = await recordQuickTransaction(input);
    const replay = await recordQuickTransaction(input);

    expect(first.success && replay.success).toBe(true);
    expect(replay.data!.duplicate).toBe(true);
    expect(replay.data!.entry.id).toBe(first.data!.entry.id);
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: first.data!.accountId } })
    ).toBe(1);
  });

  it("rejects a reference that is already used", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const first = await recordQuickTransaction(baseInput({ reference: "QT-DUP-0001" }));
    expect(first.success).toBe(true);

    const second = await recordQuickTransaction(baseInput({ reference: "QT-DUP-0001" }));
    expect(second.success).toBe(false);
    expect(second.error).toMatch(/reference/i);
  });

  it("rejects a type that is not a customer transaction", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const result = await recordQuickTransaction(baseInput({ type: "commission" }));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Cash In/i);
  });

  it("rejects a zero or missing amount", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const zero = await recordQuickTransaction(baseInput({ amount: 0 }));
    expect(zero.success).toBe(false);
    const negative = await recordQuickTransaction(baseInput({ amount: -5 }));
    expect(negative.success).toBe(false);
  });

  it("refuses to add to a day another agent owns", async () => {
    const { tenant, location, worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();
    const first = await recordQuickTransaction(baseInput());
    expect(first.success).toBe(true);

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

    const attempt = await recordQuickTransaction(baseInput());
    expect(attempt.success).toBe(false);
    expect(attempt.error).toMatch(/another agent/i);
  });

  it("refuses to add to a submitted day", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();
    const first = await recordQuickTransaction(baseInput({ amount: 50 }));
    expect(first.success).toBe(true);

    await prisma.dailyAccount.update({
      where: { id: first.data!.accountId },
      data: { status: "submitted", submittedAt: new Date() },
    });

    const attempt = await recordQuickTransaction(baseInput());
    expect(attempt.success).toBe(false);
    expect(attempt.error).toMatch(/already submitted/i);
  });

  it("cannot reach another tenant's day", async () => {
    const tenantA = await createTestTenant({ momo: true, susu: false, name: "A" });
    const tenantB = await createTestTenant({ momo: true, susu: false, name: "B" });
    const adminA = await createTestAdmin({ tenantId: tenantA.id, momo: true, susu: false });
    await setAdminSession(adminA);

    const foreignLocation = await prisma.location.create({
      data: { tenantId: tenantB.id, name: "Theirs", code: "LOC-THEIR2" },
    });
    const foreignAccount = await prisma.dailyAccount.create({
      data: {
        tenantId: tenantB.id,
        locationId: foreignLocation.id,
        workerId: adminA.id,
        businessDate: new Date(`${ghanaBusinessDate()}T00:00:00.000Z`),
        status: "draft",
        ledgerMode: "ledger",
      },
    });

    // The ledger writer is the boundary that matters: even an administrator
    // session cannot write into a day that belongs to another tenant.
    const result = await recordMomoTransaction(foreignAccount.id, {
      type: "commission",
      amount: 10,
      occurredAt: new Date().toISOString(),
      reference: `CROSS-${Date.now()}`,
      idempotencyKey: key(),
    });
    expect(result.success).toBe(false);
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: foreignAccount.id } })
    ).toBe(0);
  });
});

describe("dashboard read model", () => {
  it("reports today's totals and only the agent's own location", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);

    const notStarted = await getQuickTransactionDay();
    expect(notStarted?.canRecord).toBe(false);
    expect(notStarted?.needsStartOfDay).toBe(true);
    expect(notStarted?.accountId).toBeNull();

    await openDay();
    const empty = await getQuickTransactionDay();
    expect(empty?.canRecord).toBe(true);
    expect(empty?.accountId).not.toBeNull();
    expect(empty?.summary?.entryCount ?? 0).toBe(0);

    await recordQuickTransaction(baseInput({ amount: 30 }));
    await recordQuickTransaction(baseInput({ type: "cash_out", amount: 10 }));

    const day = await getQuickTransactionDay();
    expect(day?.accountId).not.toBeNull();
    expect(day?.summary?.entryCount).toBe(2);
    expect(day?.summary?.cashIn).toBe(30);
    expect(day?.summary?.cashOut).toBe(10);
    expect(day?.recent).toHaveLength(2);
  });

  it("returns null for an agent with no location", async () => {
    const { tenant } = await fixture();
    const homeless = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `nolocation-${Date.now()}@test.invalid`,
        fullName: "No Location",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
      },
    });
    await setWorkerSession(homeless);
    expect(await getQuickTransactionDay()).toBeNull();
  });
});

describe("end-of-day connection", () => {
  it("derives the report from recorded entries and never counts principal as profit", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    await recordQuickTransaction(baseInput({ type: "cash_in", amount: 500 }));
    await recordQuickTransaction(baseInput({ type: "cash_out", amount: 200 }));
    await recordQuickTransaction(baseInput({ type: "airtime_sale", amount: 100 }));

    const commission = await recordDayFigure({
      accountId: (await getQuickTransactionDay())!.accountId!,
      type: "commission",
      amount: 45,
      idempotencyKey: key(),
    });
    expect(commission.success).toBe(true);

    const day = await getQuickTransactionDay();
    const accountId = day!.accountId!;
    expect(day!.summary!.commission).toBe(45);
    // 500 cash in - 200 cash out + 100 airtime = +400 physical cash.
    expect(day!.summary!.cashMovement).toBe(400);

    // Opening 0/0; only commission increases accountability.
    const expectedClosing = 45;
    const form = new FormData();
    form.set("openingMomoFloat", "0");
    form.set("openingCash", "0");
    form.set("totalCashIn", "0");
    form.set("totalCashOut", "0");
    form.set("commission", "999"); // deliberately wrong: ledger mode must ignore it
    form.set("debtsCollected", "0");
    form.set("otherIncome", "0");
    form.set("totalAirtimeSold", "0");
    form.set("closingCash", String(expectedClosing));
    form.set("closingMomoFloat", "0");
    form.set("expenses", "[]");

    const saved = await saveDailyAccount(accountId, form);
    expect(saved.success).toBe(true);

    const submitted = await submitDailyAccount(accountId);
    expect(submitted.success).toBe(true);

    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stored.status).toBe("submitted");
    // The manually typed 999 is ignored: commission came from the ledger row.
    expect(Number(stored.commission)).toBe(45);
    expect(Number(stored.calculatedDifference)).toBe(0);
    expect(stored.differenceStatus.startsWith("balanced")).toBe(true);
  });

  it("still supports the totals-only workflow with no quick transactions", async () => {
    const { worker, location } = await fixture();
    await setWorkerSession(worker);

    const created = await createDailyAccount(location.id, ghanaBusinessDate());
    expect(created.success).toBe(true);
    const accountId = (created.data as { id: string }).id;

    const account = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.ledgerMode).toBe("aggregate");

    const form = new FormData();
    form.set("openingMomoFloat", "0");
    form.set("openingCash", "0");
    form.set("totalCashIn", "0");
    form.set("totalCashOut", "0");
    form.set("commission", "60");
    form.set("debtsCollected", "0");
    form.set("otherIncome", "0");
    form.set("totalAirtimeSold", "0");
    form.set("closingCash", "60");
    form.set("closingMomoFloat", "0");
    form.set("expenses", "[]");

    expect((await saveDailyAccount(accountId, form)).success).toBe(true);
    expect((await submitDailyAccount(accountId)).success).toBe(true);

    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stored.status).toBe("submitted");
    expect(Number(stored.commission)).toBe(60);
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: accountId } })
    ).toBe(0);
  });

  it("adds expenses as audited rows and subtracts them from accountability once", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    await recordQuickTransaction(baseInput({ type: "cash_in", amount: 300 }));
    const accountId = (await getQuickTransactionDay())!.accountId!;

    const first = await recordDayFigure({
      accountId,
      type: "expense",
      amount: 25,
      note: "Transport",
      idempotencyKey: key(),
    });
    expect(first.success).toBe(true);

    // A retry with the same key must not add a second expense.
    const retryKey = key();
    const a = await recordDayFigure({
      accountId,
      type: "expense",
      amount: 10,
      idempotencyKey: retryKey,
    });
    const b = await recordDayFigure({
      accountId,
      type: "expense",
      amount: 10,
      idempotencyKey: retryKey,
    });
    expect(a.success && b.success).toBe(true);

    const rows = await prisma.momoTransaction.findMany({
      where: { dailyAccountId: accountId, type: "expense" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(35);

    const day = await getQuickTransactionDay();
    expect(day!.summary!.expenses).toBe(35);
    // Expenses reduce accountability; customer principal does not touch it.
    expect(day!.summary!.netIncrease).toBe(-35);
  });
});
