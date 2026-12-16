/**
 * Cash In recipient name — end-to-end at the server-action boundary.
 *
 * Real server actions, real SQLite database, synthetic data only.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { prisma, cleanDatabase, createTestTenant, createTestAdmin } from "./setup";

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

import { normalizeGhanaPhone } from "@/lib/customer-phone";
import { normalizeRecipientName, requiresRecipientName } from "@/lib/recipient-name";
import { startBusinessDay } from "@/lib/actions/start-of-day.actions";
import {
  getQuickTransactionDay,
  recordQuickTransaction,
} from "@/lib/actions/quick-transaction.actions";
import {
  listMyTransactions,
  getMyTransactionDetail,
} from "@/lib/actions/transaction-history.actions";
import {
  getAdminLedgerView,
  reverseMomoTransaction,
  correctMomoTransaction,
  exportLedgerCsv,
} from "@/lib/actions/momo-ledger.actions";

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

let counter = 0;
function key(): string {
  counter += 1;
  return `recipient-test-key-${Date.now()}-${counter}`;
}

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "Recipient Shop", code: `LOC-RCP${Date.now() % 9999}` },
  });
  const passwordHash = await bcrypt.hash("Test1234!", 4);
  const worker = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `recipient-${Date.now()}-${Math.random().toString(36).slice(2)}@test.invalid`,
      fullName: "Recipient Worker",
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

function input(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return {
    type: "cash_in",
    network: "mtn",
    customerPhone: "0244123456",
    recipientName: "Ama Mensah",
    amount: 100,
    reference: `QT-RCP-${Date.now()}-${counter}`,
    idempotencyKey: key(),
    ...overrides,
  };
}

async function openDay() {
  const started = await startBusinessDay({ openingCash: 0, openingMomoFloat: 0 });
  expect(started.success).toBe(true);
  return started.data!.accountId;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("recipient name validation", () => {
  it("requires a real name for Cash In only", () => {
    expect(requiresRecipientName("cash_in")).toBe(true);
    expect(requiresRecipientName("cash_out")).toBe(false);
    expect(requiresRecipientName("airtime_sale")).toBe(false);

    expect(normalizeRecipientName("")).toMatchObject({ ok: false });
    expect(normalizeRecipientName("   ")).toMatchObject({ ok: false });
    expect(normalizeRecipientName("A")).toMatchObject({ ok: false });
    expect(normalizeRecipientName("Ama 123")).toMatchObject({ ok: false });
    expect(normalizeRecipientName("Ama <script>")).toMatchObject({ ok: false });
    expect(normalizeRecipientName("x".repeat(121))).toMatchObject({ ok: false });

    expect(normalizeRecipientName("  Ama   Mensah ")).toEqual({ ok: true, name: "Ama Mensah" });
    expect(normalizeRecipientName("Kofi Osei-Antwi")).toEqual({
      ok: true,
      name: "Kofi Osei-Antwi",
    });
    expect(normalizeRecipientName("N'Dri Yaw")).toEqual({ ok: true, name: "N'Dri Yaw" });
    expect(normalizeRecipientName("Akosua Adom")).toEqual({ ok: true, name: "Akosua Adom" });
  });

  it("preserves Ghanaian phone validation and normalisation", () => {
    expect(normalizeGhanaPhone("0244123456")).toEqual({
      ok: true,
      phone: "+233244123456",
      raw: "0244123456",
    });
    expect(normalizeGhanaPhone("+233 24 412 3456")).toEqual({
      ok: true,
      phone: "+233244123456",
      raw: "+233 24 412 3456",
    });
    expect(normalizeGhanaPhone("02441234567")).toMatchObject({ ok: false });
    expect(normalizeGhanaPhone("024412345a")).toMatchObject({ ok: false });
  });
});

describe("Cash In recipient name capture", () => {
  it("refuses Cash In without a recipient name and saves nothing", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    const accountId = await openDay();

    const missing = await recordQuickTransaction(input({ recipientName: "" }));
    expect(missing.success).toBe(false);
    expect(missing.error).toMatch(/recipient/i);

    const numeric = await recordQuickTransaction(input({ recipientName: "Ama 24" }));
    expect(numeric.success).toBe(false);

    expect(await prisma.momoTransaction.count({ where: { dailyAccountId: accountId } })).toBe(0);
  });

  it("saves the original phone and recipient name with the Cash In transaction", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const result = await recordQuickTransaction(
      input({
        customerPhone: "0244 123 456",
        recipientName: "  Ama   Mensah ",
        amount: 250,
        commissionAmount: 3,
      })
    );
    expect(result.success).toBe(true);
    expect(result.data?.entry.customerPhone).toBe("+233244123456");
    expect(result.data?.entry.customerPhoneRaw).toBe("0244 123 456");
    expect(result.data?.entry.recipientName).toBe("Ama Mensah");

    const row = await prisma.momoTransaction.findFirstOrThrow({
      where: { id: result.data!.entry.id },
    });
    expect(row.recipientName).toBe("Ama Mensah");
    expect(row.customerPhone).toBe("+233244123456");
    expect(row.customerPhoneRaw).toBe("0244 123 456");
    expect(Number(row.amount)).toBe(250);
    expect(Number(row.commissionAmount)).toBe(3);

    // The quick day read model exposes the name too.
    const day = await getQuickTransactionDay();
    expect(day?.recent[0]?.recipientName).toBe("Ama Mensah");
  });

  it("does not require or store a recipient name for Cash Out or Airtime", async () => {
    const { worker } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const cashOut = await recordQuickTransaction(
      input({ type: "cash_out", recipientName: "Should Not Store", amount: 80 })
    );
    expect(cashOut.success).toBe(true);
    expect(cashOut.data?.entry.recipientName).toBeNull();

    const airtime = await recordQuickTransaction(
      input({ type: "airtime_sale", recipientName: "Should Not Store", amount: 20 })
    );
    expect(airtime.success).toBe(true);
    expect(airtime.data?.entry.recipientName).toBeNull();

    const noName = await recordQuickTransaction(
      input({ type: "cash_out", recipientName: undefined, amount: 10 })
    );
    expect(noName.success).toBe(true);

    const rows = await prisma.momoTransaction.findMany();
    for (const row of rows) {
      if (row.type !== "cash_in") expect(row.recipientName).toBeNull();
    }
  });

  it("shows recipient name and phone in history, search and details without fabricating history", async () => {
    const { tenant, location, worker } = await fixture();
    await setWorkerSession(worker);
    const accountId = await openDay();

    const saved = await recordQuickTransaction(
      input({ recipientName: "Kofi Osei-Antwi", customerPhone: "0501234567" })
    );
    expect(saved.success).toBe(true);

    // Historical row: created before the field existed, with no name.
    const historical = await prisma.momoTransaction.create({
      data: {
        tenantId: tenant.id,
        locationId: location.id,
        dailyAccountId: accountId,
        workerId: worker.id,
        type: "cash_in",
        network: "mtn",
        direction: "neutral",
        amount: 50,
        businessDate: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`),
        occurredAt: new Date(),
        reference: `HIST-${Date.now()}`,
        status: "recorded",
        idempotencyKey: `hist-${Date.now()}`,
        recordedById: worker.id,
        customerPhone: null,
        recipientName: null,
      },
    });

    const list = await listMyTransactions();
    expect(list).not.toBeNull();
    const found = list!.transactions.find((row) => row.id === saved.data!.entry.id);
    expect(found?.recipientName).toBe("Kofi Osei-Antwi");
    expect(found?.customerPhone).toBe("+233501234567");

    const historicalRow = list!.transactions.find((row) => row.id === historical.id);
    expect(historicalRow?.recipientName).toBeNull();
    expect(historicalRow?.customerPhone).toBeNull();

    const byName = await listMyTransactions({ query: "Kofi" });
    expect(byName?.transactions.map((row) => row.id)).toEqual([saved.data!.entry.id]);

    const detail = await getMyTransactionDetail(saved.data!.entry.id);
    expect(detail?.recipientName).toBe("Kofi Osei-Antwi");
    expect(detail?.customerPhone).toBe("+233501234567");
    expect(detail?.customerPhoneRaw).toBe("0501234567");

    const historicalDetail = await getMyTransactionDetail(historical.id);
    expect(historicalDetail?.recipientName).toBeNull();
    expect(historicalDetail?.customerPhone).toBeNull();
  });

  it("keeps the original name permanently through reversal and correction", async () => {
    const { worker, admin } = await fixture();
    await setWorkerSession(worker);
    await openDay();

    const saved = await recordQuickTransaction(input({ recipientName: "Ama Mensah", amount: 120 }));
    expect(saved.success).toBe(true);
    const originalId = saved.data!.entry.id;

    // Worker reversal during draft.
    const reversed = await reverseMomoTransaction({
      transactionId: originalId,
      reason: "Keyed the wrong customer amount",
    });
    expect(reversed.success).toBe(true);

    const original = await prisma.momoTransaction.findFirstOrThrow({ where: { id: originalId } });
    expect(original.status).toBe("reversed");
    expect(original.recipientName).toBe("Ama Mensah");

    const reversal = await prisma.momoTransaction.findFirstOrThrow({
      where: { reversesTransactionId: originalId },
    });
    expect(reversal.recipientName).toBe("Ama Mensah");
    expect(reversal.customerPhone).toBe("+233244123456");

    // Admin correction creates a successor and leaves the original untouched.
    const second = await recordQuickTransaction(
      input({ recipientName: "Yaw Boateng", amount: 60 })
    );
    expect(second.success).toBe(true);

    await setAdminSession(admin);
    const corrected = await correctMomoTransaction({
      transactionId: second.data!.entry.id,
      amount: 65,
      occurredAt: new Date().toISOString(),
      reference: `${second.data!.entry.reference}-C`,
      recipientName: "Yaw Boateng Jnr",
      reason: "Corrected amount and recipient spelling",
      idempotencyKey: key(),
    });
    expect(corrected.success).toBe(true);

    const originalSecond = await prisma.momoTransaction.findFirstOrThrow({
      where: { id: second.data!.entry.id },
    });
    expect(originalSecond.status).toBe("corrected");
    expect(originalSecond.recipientName).toBe("Yaw Boateng");

    const successor = await prisma.momoTransaction.findFirstOrThrow({
      where: { correctsTransactionId: second.data!.entry.id },
    });
    expect(successor.recipientName).toBe("Yaw Boateng Jnr");
    expect(Number(successor.amount)).toBe(65);
  });

  it("keeps recipient name in admin ledger view and CSV export", async () => {
    const { worker, admin } = await fixture();
    await setWorkerSession(worker);
    await openDay();
    const saved = await recordQuickTransaction(
      input({ recipientName: "Adwoa Serwaa", customerPhone: "0271234567", amount: 90 })
    );
    expect(saved.success).toBe(true);

    await setAdminSession(admin);
    const ledger = await getAdminLedgerView({ type: "cash_in" });
    const entry = ledger.entries.find((row) => row.id === saved.data!.entry.id);
    expect(entry?.recipientName).toBe("Adwoa Serwaa");
    expect(entry?.customerPhone).toBe("+233271234567");

    const { csv } = await exportLedgerCsv({ type: "cash_in" });
    expect(csv.split("\n")[0]).toContain("Recipient name");
    expect(csv).toContain("Adwoa Serwaa");
  });

  it("keeps tenant isolation on history and details", async () => {
    const first = await fixture();
    await setWorkerSession(first.worker);
    await openDay();
    const saved = await recordQuickTransaction(input({ recipientName: "Private Person" }));
    expect(saved.success).toBe(true);

    const other = await fixture();
    await setWorkerSession(other.worker);
    const list = await listMyTransactions();
    expect(list?.transactions ?? []).toHaveLength(0);
    expect(await getMyTransactionDetail(saved.data!.entry.id)).toBeNull();
  });
});
