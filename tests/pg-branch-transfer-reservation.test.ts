/**
 * Phase 2 Workstream H — a requested branch transfer reserves source float.
 * Real PostgreSQL concurrency, because the guarantee is the serializable
 * transaction plus the recheck, not a mocked service.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase } from "./pg-setup";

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
  cancelBranchTransfer,
  createBranchTransfer,
  declareBranchBalance,
} from "@/lib/actions/branch-transfer.actions";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function setSession(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-admin-session",
    await new SignJWT({
      userId: user.id,
      email: user.email,
      fullName: "PG Admin",
      role: "admin",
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

async function fixture() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tenant = await prisma.businessTenant.create({
    data: {
      code: `PG-TRF-${suffix}`,
      name: "PG Transfer",
      status: "ACTIVE",
      momoEnabled: true,
      susuEnabled: false,
      onboardingStatus: "COMPLETED",
    },
  });
  const admin = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `pg-transfer-${suffix}@test.invalid`,
      fullName: "PG Transfer Admin",
      role: "admin",
      status: "active",
      passwordHash: "not-used",
      momoEnabled: true,
    },
  });
  const plan = await prisma.zeliPlan.upsert({
    where: { code: "test-growth" },
    update: {},
    create: {
      code: "test-growth",
      name: "Test Growth",
      billingInterval: "month",
      price: 150,
      currency: "GHS",
      status: "active",
      isPublic: true,
    },
  });
  await prisma.zeliSubscription.create({
    data: {
      tenantId: tenant.id,
      planId: plan.id,
      status: "active",
      provider: "paystack",
      providerReference: `PG-SUB-${suffix}`,
      amount: 150,
      currency: "GHS",
      billingTerm: "monthly",
      standardAmount: 150,
      periodStart: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      periodEnd: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
    },
  });
  const source = await prisma.location.create({
    data: { tenantId: tenant.id, name: "Source", code: `PG-SRC-${suffix}` },
  });
  const destination = await prisma.location.create({
    data: { tenantId: tenant.id, name: "Destination", code: `PG-DST-${suffix}` },
  });
  await setSession(admin);
  const declared = await declareBranchBalance({
    locationId: source.id,
    assetType: "cash",
    declaredBalance: 100,
    note: "Synthetic opening declaration",
  });
  expect(declared.success, declared.error).toBe(true);
  return { tenant, admin, source, destination };
}

function input(
  seed: Awaited<ReturnType<typeof fixture>>,
  amount: number,
  key: string
) {
  return {
    sourceLocationId: seed.source.id,
    destinationLocationId: seed.destination.id,
    assetType: "cash",
    amount,
    purpose: "Concurrent float test",
    idempotencyKey: key,
  };
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe("branch transfer reservation on PostgreSQL", () => {
  it("never lets two concurrent requests reserve the same float", async () => {
    const seed = await fixture();
    const results = await Promise.all([
      createBranchTransfer(input(seed, 60, `pg-concurrent-a-${Date.now()}`)),
      createBranchTransfer(input(seed, 60, `pg-concurrent-b-${Date.now()}`)),
    ]);
    expect(results.filter((row) => row.success)).toHaveLength(1);
    const transfers = await prisma.branchTransfer.findMany({
      where: { tenantId: seed.tenant.id, status: { in: ["requested", "approved"] } },
    });
    expect(transfers).toHaveLength(1);
    expect(transfers.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(60);
  });

  it("releases the reservation when a requested transfer is cancelled", async () => {
    const seed = await fixture();
    const first = await createBranchTransfer(input(seed, 100, `pg-cancel-first-${Date.now()}`));
    expect(first.success, first.error).toBe(true);
    const transferId = (first.data as { transferId: string }).transferId;
    const blocked = await createBranchTransfer(input(seed, 100, `pg-cancel-blocked-${Date.now()}`));
    expect(blocked.success).toBe(false);
    const cancelled = await cancelBranchTransfer({
      id: transferId,
      reason: "Cash no longer needed today",
    });
    expect(cancelled.success, cancelled.error).toBe(true);
    const second = await createBranchTransfer(input(seed, 100, `pg-cancel-second-${Date.now()}`));
    expect(second.success, second.error).toBe(true);
  });
});