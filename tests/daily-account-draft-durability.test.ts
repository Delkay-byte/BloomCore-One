/**
 * Durable MoMo daily-account drafts.
 *
 * A draft is a database record, not a browser artefact. These tests prove the
 * full server round-trip: save, fresh read, edit, re-save, and multi-day age.
 * They use only the isolated synthetic test database.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import bcrypt from "bcryptjs";
import { prisma, cleanDatabase, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({
  mockCookieStore: new Map<string, string>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mockCookieStore.has(name)
        ? { name, value: mockCookieStore.get(name)! }
        : undefined,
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
  createDailyAccount,
  getDailyAccountById,
  saveDailyAccount,
  submitDailyAccount,
} from "@/lib/actions/daily-account.actions";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");
const PASSWORD = "Test1234!";

async function setSession(user: { id: string; email: string; role?: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-worker-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "QA Agent",
      role: user.role ?? "worker",
      modules: ["momo"],
      tokenVersion: 0,
      lastActivityAt: now,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("1h")
      .sign(JWT_SECRET)
  );
}

function dailyForm(values: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

async function fixture(suffix: string) {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "QA Branch", code: `QA-${suffix}` },
  });
  const agent = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `qa-agent-${suffix}-${Date.now()}@test.invalid`,
      fullName: "QA Agent",
      role: "worker",
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      momoEnabled: true,
      locationId: location.id,
    },
  });
  await setSession(agent);
  const created = await createDailyAccount(location.id, "2026-11-21");
  expect(created.success).toBe(true);
  const id = (created.data as { id: string }).id;
  return { tenant, location, agent, id };
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
});

describe("durable MoMo daily draft persistence", () => {
  it("returns the committed save timestamp so the client can reconcile it", async () => {
    const { id } = await fixture("stamp");
    const saved = await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "100.05",
        openingMomoFloat: "200.10",
        closingCash: "150.25",
        closingMomoFloat: "160.15",
        commission: "12.34",
        debtsCollected: "5.67",
        totalAirtimeSold: "3.45",
        expenses: JSON.stringify([{ description: "Transport", amount: 2.5 }]),
      })
    );
    expect(saved.success).toBe(true);
    const data = saved.data as { updatedAt?: string } | undefined;
    expect(typeof data?.updatedAt).toBe("string");
    expect(Number.isNaN(Date.parse(data?.updatedAt ?? ""))).toBe(false);
  });

  it("round-trips every saved figure through a fresh server read", async () => {
    const { id } = await fixture("roundtrip");
    const saved = await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "100.05",
        openingMomoFloat: "200.10",
        closingCash: "150.25",
        closingMomoFloat: "160.15",
        commission: "12.34",
        debtsCollected: "5.67",
        totalAirtimeSold: "3.45",
        reconciliationNote: "Counted twice at the close",
        expenses: JSON.stringify([
          { description: "Transport", amount: 2.5 },
          { description: "Airtime stock", amount: 7.25 },
        ]),
      })
    );
    expect(saved.success).toBe(true);

    // A fresh request: no component state and no browser storage.
    const read = await getDailyAccountById(id);
    expect(read).not.toBeNull();
    expect(Number(read!.openingCash)).toBe(100.05);
    expect(Number(read!.openingMomoFloat)).toBe(200.1);
    expect(Number(read!.closingCash)).toBe(150.25);
    expect(Number(read!.closingMomoFloat)).toBe(160.15);
    expect(Number(read!.commission)).toBe(12.34);
    expect(Number(read!.debtsCollected)).toBe(5.67);
    expect(Number(read!.totalAirtimeSold)).toBe(3.45);
    expect(read!.reconciliationNote).toBe("Counted twice at the close");
    expect(read!.expenses).toHaveLength(2);
    expect(read!.expenses.map((line) => [line.description, Number(line.amount)])).toEqual([
      ["Transport", 2.5],
      ["Airtime stock", 7.25],
    ]);
  });

  it("updates the same draft on re-save and keeps unchanged figures", async () => {
    const { id } = await fixture("resave");
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "100",
        openingMomoFloat: "200",
        closingCash: "150",
        closingMomoFloat: "160",
        commission: "10",
        debtsCollected: "5",
        expenses: JSON.stringify([{ description: "Transport", amount: 2 }]),
      })
    );
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "100",
        openingMomoFloat: "200",
        closingCash: "175",
        closingMomoFloat: "160",
        commission: "11",
        debtsCollected: "5",
        expenses: JSON.stringify([{ description: "Transport", amount: 2 }]),
      })
    );

    expect(await prisma.dailyAccount.count({ where: { id } })).toBe(1);
    const read = await getDailyAccountById(id);
    expect(Number(read!.closingCash)).toBe(175);
    expect(Number(read!.commission)).toBe(11);
    expect(Number(read!.openingCash)).toBe(100);
    expect(read!.expenses).toHaveLength(1);
  });

  it("keeps saved figures readable when the draft is several days old", async () => {
    const { id } = await fixture("aged");
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "321.45",
        openingMomoFloat: "654.32",
        closingCash: "300.1",
        closingMomoFloat: "700.2",
        commission: "9.99",
        debtsCollected: "1.11",
        expenses: JSON.stringify([]),
      })
    );
    const old = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000);
    await prisma.dailyAccount.update({ where: { id }, data: { updatedAt: old } });

    const read = await getDailyAccountById(id);
    expect(Number(read!.openingCash)).toBe(321.45);
    expect(Number(read!.commission)).toBe(9.99);
    expect(read!.status).toBe("draft");
  });

  it("saving a draft creates no financial transaction and does not submit", async () => {
    const { id, tenant } = await fixture("noeffects");
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "500",
        openingMomoFloat: "1000",
        closingCash: "600",
        closingMomoFloat: "970",
        commission: "20",
        debtsCollected: "100",
        expenses: JSON.stringify([]),
      })
    );
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("draft");
    expect(await prisma.contribution.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.collectorRemittance.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.momoTransaction.count({ where: { dailyAccountId: id } })).toBe(0);
    expect(await submitDailyAccount(id).then((result) => result.success)).toBe(true);
  });

  it("refuses a stale draft save after submission", async () => {
    const { id } = await fixture("submitted");
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "100",
        openingMomoFloat: "200",
        closingCash: "150",
        closingMomoFloat: "160",
        commission: "10",
        debtsCollected: "0",
        expenses: JSON.stringify([]),
      })
    );
    expect((await submitDailyAccount(id)).success).toBe(true);
    const late = await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "999",
        openingMomoFloat: "200",
        closingCash: "150",
        closingMomoFloat: "160",
        commission: "10",
        debtsCollected: "0",
        expenses: JSON.stringify([]),
      })
    );
    expect(late.success).toBe(false);
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(Number(row.openingCash)).toBe(100);
  });

  it("does not expose a draft to a different tenant", async () => {
    const { id } = await fixture("tenant");
    await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "123.45",
        openingMomoFloat: "200",
        closingCash: "150",
        closingMomoFloat: "160",
        commission: "10",
        debtsCollected: "0",
        expenses: JSON.stringify([]),
      })
    );
    const other = await createTestTenant({ momo: true, susu: false });
    const outsider = await prisma.user.create({
      data: {
        tenantId: other.id,
        email: `outsider-${Date.now()}@test.invalid`,
        fullName: "Outsider",
        role: "worker",
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        momoEnabled: true,
      },
    });
    await setSession(outsider);
    expect(await getDailyAccountById(id)).toBeNull();
    const denied = await saveDailyAccount(
      id,
      dailyForm({
        openingCash: "1",
        openingMomoFloat: "2",
        closingCash: "3",
        closingMomoFloat: "4",
        commission: "0",
        debtsCollected: "0",
        expenses: JSON.stringify([]),
      })
    );
    expect(denied.success).toBe(false);
  });
});
