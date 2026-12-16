/**
 * End-of-Day mixed totals and closing balances.
 *
 * Real server actions and real SQLite database, synthetic data only.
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

import {
  combineDailyTransactionTotals,
  splitDailyTransactionTotals,
} from "@/lib/eod-totals";
import { startBusinessDay } from "@/lib/actions/start-of-day.actions";
import { recordQuickTransaction } from "@/lib/actions/quick-transaction.actions";
import { saveDailyAccount, submitDailyAccount } from "@/lib/actions/daily-account.actions";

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

let counter = 0;
function key(): string {
  counter += 1;
  return `eod-test-key-${Date.now()}-${counter}`;
}

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "EOD Shop", code: `LOC-EOD${Date.now() % 9999}` },
  });
  const passwordHash = await bcrypt.hash("Test1234!", 4);
  const worker = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `eod-${Date.now()}-${Math.random().toString(36).slice(2)}@test.invalid`,
      fullName: "EOD Worker",
      role: "worker",
      status: "active",
      passwordHash,
      momoEnabled: true,
      locationId: location.id,
    },
  });
  return { tenant, location, worker };
}

function quickInput(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    type: "cash_in",
    network: "mtn",
    customerPhone: "0244123456",
    recipientName: "Ama Mensah",
    amount: 100,
    reference: `QT-EOD-${Date.now()}-${counter}`,
    idempotencyKey: key(),
    ...overrides,
  };
}

function eodForm(values: Record<string, string>) {
  const form = new FormData();
  const base: Record<string, string> = {
    openingCash: "1000",
    openingMomoFloat: "500",
    closingCash: "0",
    closingMomoFloat: "0",
    additionalCommission: "0",
    debtsCollected: "0",
    manualCashIn: "0",
    manualCashOut: "0",
    manualAirtimeSale: "0",
    expenses: "[]",
    ...values,
  };
  for (const [keyName, value] of Object.entries(base)) form.set(keyName, value);
  return form;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("EOD totals helpers", () => {
  it("splits combined totals into recorded and additional manual parts", () => {
    const split = splitDailyTransactionTotals({
      totalCashIn: 250,
      totalCashOut: 100,
      totalAirtimeSold: 40,
      manualCashIn: 50,
      manualCashOut: 20,
      manualAirtimeSale: 10,
    });
    expect(split).toEqual({
      recordedCashIn: 200,
      recordedCashOut: 80,
      recordedAirtime: 30,
      additionalCashIn: 50,
      additionalCashOut: 20,
      additionalAirtime: 10,
      combinedCashIn: 250,
      combinedCashOut: 100,
      combinedAirtime: 40,
    });
  });

  it("treats aggregate-only days as additional manual with zero recorded", () => {
    const split = splitDailyTransactionTotals({
      totalCashIn: 40,
      totalCashOut: 10,
      totalAirtimeSold: 5,
      manualCashIn: 40,
      manualCashOut: 10,
      manualAirtimeSale: 5,
    });
    expect(split.recordedCashIn).toBe(0);
    expect(split.recordedCashOut).toBe(0);
    expect(split.recordedAirtime).toBe(0);
    expect(split.combinedCashIn).toBe(40);
  });

  it("never lets a manual remainder larger than the total create negative recorded figures", () => {
    const split = splitDailyTransactionTotals({
      totalCashIn: 50,
      manualCashIn: 80,
    });
    expect(split.recordedCashIn).toBe(0);
  });

  it("combines recorded and additional exactly once", () => {
    const combined = combineDailyTransactionTotals({
      recordedCashIn: 200,
      recordedCashOut: 80,
      recordedAirtime: 30,
      additionalCashIn: 50,
      additionalCashOut: 20,
      additionalAirtime: 10,
    });
    expect(combined.combinedCashIn).toBe(250);
    expect(combined.combinedCashOut).toBe(100);
    expect(combined.combinedAirtime).toBe(40);
  });
});

describe("mixed End-of-Day workflow", () => {
  it("records, saves, re-saves and submits a mixed day without double counting", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);

    const started = await startBusinessDay({ openingCash: 1000, openingMomoFloat: 500 });
    expect(started.success).toBe(true);
    const accountId = started.data!.accountId;

    // Digital transactions: Cash In 200 (commission 4), Cash Out 80, Airtime 30.
    expect(
      (
        await recordQuickTransaction(
          quickInput({ type: "cash_in", amount: 200, commissionAmount: 4 })
        )
      ).success
    ).toBe(true);
    expect(
      (await recordQuickTransaction(quickInput({ type: "cash_out", amount: 80 }))).success
    ).toBe(true);
    expect(
      (await recordQuickTransaction(quickInput({ type: "airtime_sale", amount: 30 }))).success
    ).toBe(true);

    // Additional handled but not entered individually: Cash In 50, Cash Out 20, Airtime 10.
    // Additional commission 6. Expected closing = 1500 + (4 + 6) = 1510.
    const form = eodForm({
      closingCash: "1010",
      closingMomoFloat: "500",
      manualCashIn: "50",
      manualCashOut: "20",
      manualAirtimeSale: "10",
      additionalCommission: "6",
    });

    const saved = await saveDailyAccount(accountId, form);
    expect(saved.success).toBe(true);

    const draft = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(draft.totalCashIn)).toBe(250);
    expect(Number(draft.totalCashOut)).toBe(100);
    expect(Number(draft.totalAirtimeSold)).toBe(40);
    expect(Number(draft.manualCashIn)).toBe(50);
    expect(Number(draft.manualCashOut)).toBe(20);
    expect(Number(draft.manualAirtimeSale)).toBe(10);
    expect(Number(draft.commission)).toBe(10);
    expect(Number(draft.additionalCommission)).toBe(6);
    expect(Number(draft.closingCash)).toBe(1010);
    expect(Number(draft.closingMomoFloat)).toBe(500);
    expect(Number(draft.calculatedDifference)).toBe(0);

    // Saving the same figures again must not accumulate the manual remainder.
    const savedAgain = await saveDailyAccount(accountId, form);
    expect(savedAgain.success).toBe(true);
    const afterSecondSave = await prisma.dailyAccount.findUniqueOrThrow({
      where: { id: accountId },
    });
    expect(Number(afterSecondSave.totalCashIn)).toBe(250);
    expect(Number(afterSecondSave.totalCashOut)).toBe(100);
    expect(Number(afterSecondSave.totalAirtimeSold)).toBe(40);
    expect(Number(afterSecondSave.commission)).toBe(10);

    const submitted = await submitDailyAccount(accountId);
    expect(submitted.success).toBe(true);
    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stored.status).toBe("submitted");
    expect(Number(stored.totalCashIn)).toBe(250);
    expect(Number(stored.totalCashOut)).toBe(100);
    expect(Number(stored.totalAirtimeSold)).toBe(40);
    expect(Number(stored.commission)).toBe(10);
    expect(Number(stored.calculatedDifference)).toBe(0);
    expect(stored.differenceStatus.startsWith("balanced")).toBe(true);

    // The stored split matches what the report displays.
    const split = splitDailyTransactionTotals({
      totalCashIn: stored.totalCashIn,
      totalCashOut: stored.totalCashOut,
      totalAirtimeSold: stored.totalAirtimeSold,
      manualCashIn: stored.manualCashIn,
      manualCashOut: stored.manualCashOut,
      manualAirtimeSale: stored.manualAirtimeSale,
    });
    expect(split.recordedCashIn).toBe(200);
    expect(split.additionalCashIn).toBe(50);
    expect(split.combinedCashIn).toBe(250);
    expect(split.recordedCashOut).toBe(80);
    expect(split.combinedCashOut).toBe(100);
    expect(split.recordedAirtime).toBe(30);
    expect(split.combinedAirtime).toBe(40);

    // Ledger rows themselves are untouched: three original entries, nothing duplicated.
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: accountId, status: "recorded" } })
    ).toBe(3);
  });

  it("keeps a shortage explained and preserved when closing cash is lower than expected", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    const started = await startBusinessDay({ openingCash: 100, openingMomoFloat: 50 });
    const accountId = started.data!.accountId;

    expect((await recordQuickTransaction(quickInput({ amount: 40, commissionAmount: 2 }))).success).toBe(
      true
    );

    // Opening capital floor = 100 + 50 = 150. Commission 2 lifts the full
    // expected closing to 152; counted 140 is below the opening capital floor,
    // so the accountability difference is 140 - 150 = -10 (a GH₵10 shortage).
    const shortageForm = eodForm({
      openingCash: "100",
      openingMomoFloat: "50",
      closingCash: "90",
      closingMomoFloat: "50",
      manualCashIn: "10",
      additionalCommission: "0",
    });
    expect((await saveDailyAccount(accountId, shortageForm)).success).toBe(true);
    const draft = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(draft.calculatedDifference)).toBe(-10);
    expect(Number(draft.totalCashIn)).toBe(50);
    expect(Number(draft.commission)).toBe(2);

    // Submitting without a shortage explanation is refused and the figures stay.
    const refused = await submitDailyAccount(accountId);
    expect(refused.success).toBe(false);
    expect(refused.error).toMatch(/shortage/i);

    const explained = eodForm({
      openingCash: "100",
      openingMomoFloat: "50",
      closingCash: "90",
      closingMomoFloat: "50",
      manualCashIn: "10",
      additionalCommission: "0",
      reconciliationNote: "GH₵10 cash was used for transport and not recorded as an expense.",
    });
    expect((await saveDailyAccount(accountId, explained)).success).toBe(true);
    expect((await submitDailyAccount(accountId)).success).toBe(true);

    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(stored.closingCash)).toBe(90);
    expect(Number(stored.closingMomoFloat)).toBe(50);
    expect(Number(stored.calculatedDifference)).toBe(-10);
    expect(stored.differenceStatus.startsWith("shortage")).toBe(true);
  });

  it("keeps aggregate-only days working with manual totals only", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    const started = await startBusinessDay({ openingCash: 100, openingMomoFloat: 50 });
    const accountId = started.data!.accountId;

    // Opening total 150, commission 20 -> expected closing 170. Counted
    // closing 120 + 50 = 170 sits exactly on expected closing, so balanced.
    const form = eodForm({
      openingCash: "100",
      openingMomoFloat: "50",
      closingCash: "120",
      closingMomoFloat: "50",
      manualCashIn: "40",
      manualCashOut: "10",
      manualAirtimeSale: "5",
      additionalCommission: "20",
    });
    expect((await saveDailyAccount(accountId, form)).success).toBe(true);
    expect((await submitDailyAccount(accountId)).success).toBe(true);
    const stored = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(Number(stored.totalCashIn)).toBe(40);
    expect(Number(stored.totalCashOut)).toBe(10);
    expect(Number(stored.totalAirtimeSold)).toBe(5);
    expect(Number(stored.commission)).toBe(20);
    expect(Number(stored.calculatedDifference)).toBe(0);
    expect(
      await prisma.momoTransaction.count({ where: { dailyAccountId: accountId } })
    ).toBe(0);
  });
});
