/**
 * MoMo daily reporting improvements.
 *
 * Covers the real operating cases:
 *   - a previous business date entered later keeps its business date while the
 *     real creation/submission timestamps stay in real time;
 *   - a missing previous day never blocks today's report;
 *   - a late historical close flags the newer report without rewriting it;
 *   - management float adjustments explain an opening position and are not a
 *     shortage;
 *   - the opening-discrepancy and closing-shortage explanations stay
 *     independent.
 *
 * Uses only the isolated synthetic SQLite test database.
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
  getMomoDailyReportingControls,
  saveDailyAccount,
  submitDailyAccount,
} from "@/lib/actions/daily-account.actions";
import { ghanaBusinessDate } from "@/lib/momo-daily-reporting";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");
const PASSWORD = "Test1234!";
const VALID_REASON =
  "Opening cash was recounted before trading; the prior close was reviewed.";
const ADJUSTMENT_REASON = "Management collected part of yesterday's cash.";
const SHORTAGE_NOTE =
  "GH\u20b5500 went on an unrecorded supplier payment; the receipt is filed.";

/** A business date relative to today, so the tests never use a future date. */
function dayKey(offsetDays: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function setSession(user: { id: string; email: string; role?: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    user.role === "admin" ? "bik-admin-session" : "bik-worker-session",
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

function form(values: Record<string, string> = {}) {
  const data = new FormData();
  const base: Record<string, string> = {
    openingCash: "1000",
    openingMomoFloat: "0",
    closingCash: "1000",
    closingMomoFloat: "0",
    commission: "0",
    debtsCollected: "0",
    totalAirtimeSold: "0",
    expenses: JSON.stringify([]),
  };
  for (const [key, value] of Object.entries({ ...base, ...values })) {
    data.set(key, value);
  }
  return data;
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
  return { tenant, location, agent };
}

async function createFor(locationId: string, businessDate: string) {
  const created = await createDailyAccount(locationId, businessDate);
  expect(created.success).toBe(true);
  return (created.data as { id: string }).id;
}

/** A reviewed previous close is what the carry-forward rule accepts. */
async function seedPriorClose(
  tenantId: string,
  locationId: string,
  agentId: string,
  businessDate: string,
  cash: number,
  float = 0
) {
  return prisma.dailyAccount.create({
    data: {
      tenantId,
      locationId,
      workerId: agentId,
      businessDate: new Date(`${businessDate}T00:00:00.000Z`),
      status: "reviewed",
      openingCash: 0,
      openingMomoFloat: 0,
      closingCash: cash,
      closingMomoFloat: float,
      reviewedAt: new Date(),
      reviewedBy: agentId,
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
});

describe("backdated daily reports", () => {
  it("keeps the chosen business date while the real creation time stays today", async () => {
    const { location } = await fixture("backdate");
    const yesterday = dayKey(-1);
    const before = new Date();

    const id = await createFor(location.id, yesterday);
    const read = await getDailyAccountById(id);

    expect(read!.businessDate.toISOString().slice(0, 10)).toBe(yesterday);
    expect(read!.lateEntry).toBe(true);
    expect(greeDate(read!.createdAt)).toBe(ghanaBusinessDate());
    expect(new Date(read!.createdAt).getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(read!.submittedAt).toBeNull();
  });

  it("rejects a future business date", async () => {
    const { location } = await fixture("future");
    const result = await createDailyAccount(location.id, dayKey(1));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/future/i);
    expect(
      await prisma.dailyAccount.count({ where: { locationId: location.id } })
    ).toBe(0);
  });

  it("rejects an invalid business date without writing a row", async () => {
    const { location } = await fixture("invalid-date");
    for (const value of ["2026-02-31", "05/12/2026", ""]) {
      const result = await createDailyAccount(location.id, value);
      expect(result.success).toBe(false);
    }
    expect(
      await prisma.dailyAccount.count({ where: { locationId: location.id } })
    ).toBe(0);
  });

  it("offers the existing report instead of creating a duplicate", async () => {
    const { location } = await fixture("duplicate");
    const date = dayKey(-1);
    const first = await createFor(location.id, date);

    const again = await createDailyAccount(location.id, date);
    expect(again.success).toBe(false);
    expect((again.data as { existingId?: string }).existingId).toBe(first);
    expect(
      await prisma.dailyAccount.count({
        where: { locationId: location.id, businessDate: new Date(`${date}T00:00:00.000Z`) },
      })
    ).toBe(1);
  });

  it("saves a historical draft, survives a new session and keeps every figure", async () => {
    const { location, agent } = await fixture("resume");
    const date = dayKey(-2);
    const id = await createFor(location.id, date);

    const saved = await saveDailyAccount(
      id,
      form({
        openingCash: "1450.75",
        openingMomoFloat: "320.25",
        closingCash: "1500.10",
        closingMomoFloat: "300.90",
        commission: "30",
        debtsCollected: "12.50",
        totalAirtimeSold: "45",
        expenses: JSON.stringify([{ description: "Transport", amount: 7.25 }]),
        openingAdjustmentReason: VALID_REASON,
      })
    );
    expect(saved.success).toBe(true);

    // Sign out and in again: only the server record survives.
    mockCookieStore.clear();
    await setSession(agent);
    const read = await getDailyAccountById(id);
    expect(read!.status).toBe("draft");
    expect(read!.businessDate.toISOString().slice(0, 10)).toBe(date);
    expect(Number(read!.openingCash)).toBe(1450.75);
    expect(Number(read!.openingMomoFloat)).toBe(320.25);
    expect(Number(read!.closingCash)).toBe(1500.1);
    expect(Number(read!.closingMomoFloat)).toBe(300.9);
    expect(Number(read!.commission)).toBe(30);
    expect(Number(read!.debtsCollected)).toBe(12.5);
    expect(read!.expenses).toHaveLength(1);
  });

  it("submits a historical report and today's report independently", async () => {
    const { location } = await fixture("independent-days");
    const yesterday = dayKey(-1);
    const today = dayKey(0);

    const monday = await createFor(location.id, yesterday);
    expect(
      (
        await saveDailyAccount(
          monday,
          form({ openingCash: "500", closingCash: "540", commission: "40" })
        )
      ).success
    ).toBe(true);
    expect((await submitDailyAccount(monday)).success).toBe(true);

    const tuesday = await createFor(location.id, today);
    // Tuesday's opening is the previous close plus the day's commission; an
    // explanation is stored because the previous day was submitted, not reviewed.
    expect(
      (
        await saveDailyAccount(
          tuesday,
          form({
            openingCash: "540",
            closingCash: "560",
            commission: "20",
            openingAdjustmentReason: VALID_REASON,
          })
        )
      ).success
    ).toBe(true);
    expect((await submitDailyAccount(tuesday)).success).toBe(true);

    const rows = await prisma.dailyAccount.findMany({
      where: { locationId: location.id },
      orderBy: { businessDate: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0].businessDate.toISOString().slice(0, 10)).toBe(yesterday);
    expect(rows[1].businessDate.toISOString().slice(0, 10)).toBe(today);
    expect(rows[1].status).toBe("submitted");
    // The real submission time is today for both, never backdated.
    for (const row of rows) {
      expect(row.submittedAt).not.toBeNull();
      expect(greeDate(row.submittedAt!.toISOString())).toBe(ghanaBusinessDate());
    }
  });

  it("does not expose a historical draft to another agent or tenant", async () => {
    const { location, tenant } = await fixture("isolation");
    const id = await createFor(location.id, dayKey(-1));
    await saveDailyAccount(id, form({ openingCash: "950", openingAdjustmentReason: VALID_REASON }));

    const otherTenant = await createTestTenant({ momo: true, susu: false });
    const otherLocation = await prisma.location.create({
      data: { tenantId: otherTenant.id, name: "Other", code: "QA-OTHER" },
    });
    const outsider = await prisma.user.create({
      data: {
        tenantId: otherTenant.id,
        email: `outsider-${Date.now()}@test.invalid`,
        fullName: "Outsider",
        role: "worker",
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        momoEnabled: true,
        locationId: otherLocation.id,
      },
    });
    await setSession(outsider);
    expect(await getDailyAccountById(id)).toBeNull();
    expect((await saveDailyAccount(id, form({ openingCash: "1" }))).success).toBe(false);

    const secondAgent = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `second-${Date.now()}@test.invalid`,
        fullName: "Second Agent",
        role: "worker",
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        momoEnabled: true,
        locationId: location.id,
      },
    });
    await setSession(secondAgent);
    expect(await getDailyAccountById(id)).toBeNull();
    expect((await submitDailyAccount(id)).success).toBe(false);
  });
});

describe("a missing previous day never blocks today", () => {
  it("saves and submits today's report while yesterday is missing", async () => {
    const { location } = await fixture("missing-yesterday");
    const id = await createFor(location.id, dayKey(0));
    const saved = await saveDailyAccount(
      id,
      form({ openingCash: "800", closingCash: "900", commission: "100" })
    );
    expect(saved.success).toBe(true);
    expect((await submitDailyAccount(id)).success).toBe(true);

    const read = await getDailyAccountById(id);
    expect(read!.openingDifference).toBeNull();
    expect(read!.status).toBe("submitted");
  });

  it("flags the newer report when the missing day is entered late and never rewrites it", async () => {
    const { location, tenant, agent } = await fixture("late-flag");
    const mondayDate = dayKey(-2);
    const tuesdayDate = dayKey(-1);
    const tuesdayOpeningCash = 1000;

    // Tuesday is recorded and submitted while Monday is still missing.
    const tuesday = await createFor(location.id, tuesdayDate);
    expect(
      (
        await saveDailyAccount(
          tuesday,
          form({
            openingCash: String(tuesdayOpeningCash),
            closingCash: "1000",
            commission: "0",
          })
        )
      ).success
    ).toBe(true);
    expect((await submitDailyAccount(tuesday)).success).toBe(true);
    const before = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: tuesday } });

    // Wednesday: Monday is entered late and closes at a different figure.
    const monday = await createFor(location.id, mondayDate);
    expect(
      (
        await saveDailyAccount(
          monday,
          form({ openingCash: "5000", closingCash: "5000", commission: "0" })
        )
      ).success
    ).toBe(true);
    expect((await submitDailyAccount(monday)).success).toBe(true);

    const flags = await prisma.dailyAccountReconciliationFlag.findMany({
      where: { tenantId: tenant.id, affectedAccountId: tuesday },
    });
    expect(flags).toHaveLength(1);
    expect(flags[0].status).toBe("open");
    expect(Number(flags[0].difference)).toBe(-4000);
    expect(flags[0].sourceBusinessDate.toISOString().slice(0, 10)).toBe(mondayDate);

    // Tuesday was not altered in any way: no rewrite, no artificial shortage.
    const after = await prisma.dailyAccount.findUniqueOrThrow({ where: { id: tuesday } });
    expect(Number(after.openingCash)).toBe(Number(before.openingCash));
    expect(Number(after.closingCash)).toBe(Number(before.closingCash));
    expect(after.status).toBe("submitted");
    expect(after.submittedAt?.toISOString()).toBe(before.submittedAt?.toISOString());
    expect(Number(after.calculatedDifference)).toBe(0);

    // The agent sees the reconciliation on the newer report.
    const read = await getDailyAccountById(tuesday);
    expect(read!.reconciliationFlags).toHaveLength(1);
  });

  it("does not flag a new report when the late historical close agrees with the opening", async () => {
    const { location } = await fixture("late-agrees");
    const tuesday = await createFor(location.id, dayKey(-1));
    await saveDailyAccount(
      tuesday,
      form({ openingCash: "1000", closingCash: "1000" })
    );
    await submitDailyAccount(tuesday);

    const monday = await createFor(location.id, dayKey(-2));
    await saveDailyAccount(monday, form({ openingCash: "1000", closingCash: "1000" }));
    await submitDailyAccount(monday);

    expect(
      await prisma.dailyAccountReconciliationFlag.count({ where: { affectedAccountId: tuesday } })
    ).toBe(0);
  });
});

describe("management float adjustments", () => {
  it("accepts a documented addition as an explanation, not a shortage", async () => {
    const { tenant, location, agent } = await fixture("add-cash");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-2), 1000);
    const id = await createFor(location.id, dayKey(-1));

    const saved = await saveDailyAccount(
      id,
      form({
        openingCash: "1200",
        closingCash: "1200",
        openingCashAdded: "200",
        openingFloatAdjustmentNote: ADJUSTMENT_REASON,
        openingAdjustmentReference: "MGMT-REF-1",
      })
    );
    expect(saved.success).toBe(true);

    const read = await getDailyAccountById(id);
    expect(read!.openingReconciliation!.expectedCash).toBe(1200);
    expect(read!.openingReconciliation!.material).toBe(false);
    expect(read!.openingReconciliation!.documentedAdjustment).toBe(true);

    // No discrepancy explanation is required because the adjustment explains it.
    const submitted = await submitDailyAccount(id);
    expect(submitted.success).toBe(true);
    expect(Number((await prisma.dailyAccount.findUniqueOrThrow({ where: { id } })).calculatedDifference)).toBe(0);
  });

  it("accepts documented E-cash additions and collections per pocket", async () => {
    const { tenant, location, agent } = await fixture("pockets");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-2), 1000, 500);
    const id = await createFor(location.id, dayKey(-1));

    await saveDailyAccount(
      id,
      form({
        openingCash: "700",
        openingMomoFloat: "800",
        closingCash: "700",
        closingMomoFloat: "800",
        openingCashWithdrawn: "300",
        openingFloatAdded: "300",
        openingFloatAdjustmentNote: "Management moved 300 from cash to E-cash.",
      })
    );
    const read = await getDailyAccountById(id);
    expect(read!.openingReconciliation!.expectedCash).toBe(700);
    expect(read!.openingReconciliation!.expectedFloat).toBe(800);
    expect(read!.openingReconciliation!.material).toBe(false);
    expect((await submitDailyAccount(id)).success).toBe(true);
  });

  it("still flags a residual unexplained difference after the adjustment", async () => {
    const { tenant, location, agent } = await fixture("residual");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-2), 1000);
    const id = await createFor(location.id, dayKey(-1));

    await saveDailyAccount(
      id,
      form({
        openingCash: "1200",
        closingCash: "1200",
        openingCashAdded: "100",
        openingFloatAdjustmentNote: ADJUSTMENT_REASON,
      })
    );
    const read = await getDailyAccountById(id);
    expect(read!.openingReconciliation!.material).toBe(true);
    expect(read!.openingReconciliation!.totalDifference).toBe(100);

    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/opening balance/i);
  });

  it("requires a reason for a recorded adjustment but never for a draft save", async () => {
    const { tenant, location, agent } = await fixture("adjustment-reason");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-2), 1000);
    const id = await createFor(location.id, dayKey(-1));

    const saved = await saveDailyAccount(
      id,
      form({
        openingCash: "1200",
        closingCash: "1200",
        openingCashAdded: "200",
      })
    );
    expect(saved.success).toBe(true);

    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/reason for the adjustment/i);
  });
});

describe("closing shortage stays separate from opening discrepancy", () => {
  it("reports no shortage when closing equals opening", async () => {
    const { location } = await fixture("no-shortage");
    const id = await createFor(location.id, dayKey(0));
    await saveDailyAccount(id, form({ openingCash: "1000", closingCash: "1000" }));
    expect((await submitDailyAccount(id)).success).toBe(true);
  });

  it("reports no shortage when closing exceeds opening", async () => {
    const { location } = await fixture("surplus");
    const id = await createFor(location.id, dayKey(0));
    await saveDailyAccount(
      id,
      form({ openingCash: "1000", closingCash: "1100", commission: "100" })
    );
    expect((await submitDailyAccount(id)).success).toBe(true);
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(String(row.differenceStatus)).toMatch(/balanced/);
  });

  it("requires the closing shortage explanation and not the opening one", async () => {
    const { location } = await fixture("shortage-separate");
    const id = await createFor(location.id, dayKey(0));

    await saveDailyAccount(
      id,
      form({
        openingCash: "1000",
        closingCash: "400",
        openingAdjustmentReason: VALID_REASON,
      })
    );
    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/shortage/i);
    expect(blocked.error).not.toMatch(/opening balance differs/i);

    await saveDailyAccount(
      id,
      form({
        openingCash: "1000",
        closingCash: "400",
        openingAdjustmentReason: VALID_REASON,
        reconciliationNote: SHORTAGE_NOTE,
      })
    );
    expect((await submitDailyAccount(id)).success).toBe(true);
  });

  it("does not let the closing note satisfy an opening discrepancy", async () => {
    const { tenant, location, agent } = await fixture("closing-note-not-opening");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-2), 1000);
    const id = await createFor(location.id, dayKey(-1));

    await saveDailyAccount(
      id,
      form({
        openingCash: "900",
        closingCash: "900",
        reconciliationNote: SHORTAGE_NOTE,
      })
    );
    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/opening balance/i);
  });
});

describe("approved financial treatment is preserved", () => {
  it("counts debts collected as money received and airtime as a pocket transfer", async () => {
    const { location } = await fixture("financial-rules");
    const id = await createFor(location.id, dayKey(0));
    await saveDailyAccount(
      id,
      form({
        openingCash: "1000",
        openingMomoFloat: "500",
        closingCash: "1000",
        closingMomoFloat: "500",
        debtsCollected: "100",
        totalAirtimeSold: "300",
      })
    );
    const read = await getDailyAccountById(id);
    // Debts collected raise the money to account for; airtime does not.
    expect(Number(read!.calculatedDifference)).toBe(0);
    expect((await submitDailyAccount(id)).success).toBe(true);
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    // Opening 1500, debts 100, closing 1500: increase not retained, no shortage.
    expect(Number(row.calculatedDifference)).toBe(0);
    expect(String(row.differenceStatus)).toMatch(/balanced/);
  });
});

describe("audit and immutability", () => {
  it("records historical creation, submission and adjustment events with real timestamps", async () => {
    const { tenant, location, agent } = await fixture("audit");
    await seedPriorClose(tenant.id, location.id, agent.id, dayKey(-3), 1000);
    const id = await createFor(location.id, dayKey(-1));
    await saveDailyAccount(
      id,
      form({
        openingCash: "1200",
        closingCash: "1200",
        openingCashAdded: "200",
        openingFloatAdjustmentNote: ADJUSTMENT_REASON,
      })
    );
    expect((await submitDailyAccount(id)).success).toBe(true);

    const actions = await prisma.auditLog.findMany({
      where: { tenantId: tenant.id },
      select: { action: true, createdAt: true, details: true },
    });
    const names = actions.map((row) => row.action);
    expect(names).toContain("daily_account.historical_entry_created");
    expect(names).toContain("daily_account.opening_float_adjustment_recorded");
    expect(names).toContain("daily_account.historical_entry_submitted");
    for (const row of actions) {
      expect(row.createdAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    }
  });

  it("cannot overwrite a submitted historical report through a draft save", async () => {
    const { location } = await fixture("locked");
    const id = await createFor(location.id, dayKey(-1));
    await saveDailyAccount(id, form({ openingCash: "900", closingCash: "900" }));
    expect((await submitDailyAccount(id)).success).toBe(true);

    const late = await saveDailyAccount(id, form({ openingCash: "1", closingCash: "1" }));
    expect(late.success).toBe(false);
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(Number(row.openingCash)).toBe(900);
  });

  it("rejects a cross-tenant management request", async () => {
    const { location } = await fixture("controls-scope");
    const id = await createFor(location.id, dayKey(-1));
    await saveDailyAccount(id, form({ openingCash: "900", openingAdjustmentReason: VALID_REASON }));
    await submitDailyAccount(id);

    const otherTenant = await createTestTenant({ momo: true, susu: false });
    const otherLocation = await prisma.location.create({
      data: { tenantId: otherTenant.id, name: "Other", code: "QA-SCOPE-OTHER" },
    });
    const otherAdmin = await prisma.user.create({
      data: {
        tenantId: otherTenant.id,
        email: `other-admin-${Date.now()}@test.invalid`,
        fullName: "Other Admin",
        role: "admin",
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        momoEnabled: true,
        locationId: otherLocation.id,
      },
    });
    await setSession(otherAdmin);

    const controls = await getMomoDailyReportingControls({});
    expect(controls.accounts.map((account) => account.id)).not.toContain(id);
    expect(controls.accounts).toHaveLength(0);
  });
});

function greeDate(value: string): string {
  return value.slice(0, 10);
}
