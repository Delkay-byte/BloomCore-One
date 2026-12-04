/**
 * Draft persistence and the opening-balance continuity rule.
 *
 * The reported agent symptom was "I save my figures, the page says saved, and
 * when I come back the draft is empty". The cause was not draft storage: the
 * server refused the *save* whenever today's opening balance differed from the
 * previous close and no explanation had been entered, so nothing was ever
 * written. The device-local autosave still reported success, and the next visit
 * restored the last figures that had actually reached the database.
 *
 * The contract pinned here:
 *   - Save as Draft always stores the figures, including an unexplained or
 *     partially explained opening difference, and keeps the typed explanation.
 *   - Submission still refuses an unexplained material difference, names the
 *     opening-balance field, and leaves the draft intact.
 *   - The closing-shortage explanation remains an independent submission rule.
 *   - Both refusals produce one structured audit event with no money in it.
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
  saveDailyAccount,
  submitDailyAccount,
} from "@/lib/actions/daily-account.actions";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");
const PASSWORD = "Test1234!";
const VALID_REASON =
  "Opening cash was re-counted before trading; prior close reviewed.";
const SHORTAGE_NOTE =
  "GH\u20b5500 was taken for an unrecorded supplier payment; receipt filed.";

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

function formWith(overrides: Record<string, string> = {}) {
  return dailyForm({
    openingCash: "1000",
    openingMomoFloat: "0",
    closingCash: "1050",
    closingMomoFloat: "0",
    commission: "50",
    debtsCollected: "0",
    totalAirtimeSold: "0",
    expenses: JSON.stringify([]),
    ...overrides,
  });
}

async function makeAgent(tenantId: string, locationId: string, tag: string) {
  return prisma.user.create({
    data: {
      tenantId,
      email: `qa-agent-${tag}-${Date.now()}@test.invalid`,
      fullName: "QA Agent",
      role: "worker",
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      momoEnabled: true,
      locationId,
    },
  });
}

/**
 * A branch with a recorded previous close and today's draft.
 * `todayOpening` writes today's opening figures directly, the way a reopened
 * draft already holds them.
 */
async function fixture(options: {
  suffix: string;
  priorClose?: { cash: number; float: number };
  todayOpening?: { cash: number; float: number };
}) {
  const tenant = await createTestTenant({ momo: true, susu: false });
  const location = await prisma.location.create({
    data: { tenantId: tenant.id, name: "QA Branch", code: `QA-${options.suffix}` },
  });
  const agent = await makeAgent(tenant.id, location.id, options.suffix);
  await setSession(agent);

  if (options.priorClose) {
    const yesterday = await createDailyAccount(location.id, "2026-11-20");
    expect(yesterday.success).toBe(true);
    await prisma.dailyAccount.update({
      where: { id: (yesterday.data as { id: string }).id },
      data: {
        status: "submitted",
        submittedAt: new Date(),
        openingCash: 0,
        openingMomoFloat: 0,
        closingCash: options.priorClose.cash,
        closingMomoFloat: options.priorClose.float,
      },
    });
  }

  const today = await createDailyAccount(location.id, "2026-11-21");
  expect(today.success).toBe(true);
  const id = (today.data as { id: string }).id;

  if (options.todayOpening) {
    await prisma.dailyAccount.update({
      where: { id },
      data: {
        openingCash: options.todayOpening.cash,
        openingMomoFloat: options.todayOpening.float,
      },
    });
  }

  return { tenant, location, agent, id };
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
});

describe("Save as Draft persists incomplete work", () => {
  it("stores a draft whose opening balance matches the previous close", async () => {
    const { id } = await fixture({
      suffix: "match",
      priorClose: { cash: 1000, float: 0 },
    });

    const saved = await saveDailyAccount(
      id,
      formWith({ openingCash: "1000", openingAdjustmentReason: "" })
    );
    expect(saved.success).toBe(true);
    expect(typeof (saved.data as { updatedAt?: string }).updatedAt).toBe("string");

    const read = await getDailyAccountById(id);
    expect(read!.openingDifference!.material).toBe(false);
    expect(Number(read!.openingCash)).toBe(1000);
  });

  it("stores a draft with a material opening difference and NO explanation", async () => {
    // Yesterday closed at 1,000; today opens at 950: GH\u20b550 unexplained.
    // This is the exact case that used to be refused and left the draft empty.
    const { id } = await fixture({
      suffix: "unexplained",
      priorClose: { cash: 1000, float: 0 },
    });

    const saved = await saveDailyAccount(
      id,
      formWith({
        openingCash: "950",
        closingCash: "1000",
        commission: "50",
        debtsCollected: "0",
        expenses: JSON.stringify([{ description: "Transport", amount: 5.5 }]),
      })
    );
    expect(saved.success).toBe(true);

    // 4 + 5: the figures are on the server, not only in the browser.
    const read = await getDailyAccountById(id);
    expect(Number(read!.openingCash)).toBe(950);
    expect(Number(read!.closingCash)).toBe(1000);
    expect(Number(read!.commission)).toBe(50);
    expect(read!.expenses).toHaveLength(1);
    expect(Number(read!.expenses[0].amount)).toBe(5.5);
    expect(read!.openingAdjustmentReason).toBeNull();
    expect(read!.openingDifference!.material).toBe(true);
    expect(read!.openingBalanceSource).toBe("manual_adjusted");
  });

  it("keeps a partly typed explanation and restores it later", async () => {
    const { id } = await fixture({
      suffix: "partial",
      priorClose: { cash: 1000, float: 0 },
    });

    const first = await saveDailyAccount(
      id,
      formWith({ openingCash: "950", openingAdjustmentReason: "Counted" })
    );
    expect(first.success).toBe(true);

    const read = await getDailyAccountById(id);
    expect(read!.openingAdjustmentReason).toBe("Counted");

    // 6 + 7: complete the explanation later and save again.
    const second = await saveDailyAccount(
      id,
      formWith({ openingCash: "950", openingAdjustmentReason: VALID_REASON })
    );
    expect(second.success).toBe(true);
    const reread = await getDailyAccountById(id);
    expect(reread!.openingAdjustmentReason).toBe(VALID_REASON);
  });

  it("accepts repeated edits and keeps the latest figures on one record", async () => {
    const { id } = await fixture({
      suffix: "re-save",
      priorClose: { cash: 1000, float: 0 },
    });

    for (const closing of ["1010", "1020", "1030"]) {
      const saved = await saveDailyAccount(
        id,
        formWith({ openingCash: "950", closingCash: closing, commission: "0" })
      );
      expect(saved.success).toBe(true);
    }
    expect(await prisma.dailyAccount.count({ where: { id } })).toBe(1);
    const read = await getDailyAccountById(id);
    expect(Number(read!.closingCash)).toBe(1030);
    expect(Number(read!.openingCash)).toBe(950);
  });

  it("restores the saved figures in a later session (new sign-in)", async () => {
    const { id, agent } = await fixture({
      suffix: "later-session",
      priorClose: { cash: 1000, float: 0 },
    });

    await saveDailyAccount(
      id,
      formWith({ openingCash: "950", closingCash: "1420.75", commission: "12.25" })
    );

    // Sign out, sign in again: only the server record survives.
    mockCookieStore.clear();
    await setSession(agent);

    const read = await getDailyAccountById(id);
    expect(Number(read!.openingCash)).toBe(950);
    expect(Number(read!.closingCash)).toBe(1420.75);
    expect(Number(read!.commission)).toBe(12.25);
    expect(read!.status).toBe("draft");
  });

  it("a rejected save does not erase the previous valid draft", async () => {
    const { id } = await fixture({
      suffix: "rejected-keeps",
      priorClose: { cash: 1000, float: 0 },
    });

    const good = await saveDailyAccount(
      id,
      formWith({ openingCash: "950", closingCash: "1200", commission: "20" })
    );
    expect(good.success).toBe(true);

    // A negative counted figure is still rejected by schema validation: draft
    // validation is relaxed for the explanation rule only, never for data
    // integrity.
    const bad = await saveDailyAccount(
      id,
      formWith({ openingCash: "950", closingCash: "-5", commission: "20" })
    );
    expect(bad.success).toBe(false);

    const read = await getDailyAccountById(id);
    expect(Number(read!.closingCash)).toBe(1200);
    expect(Number(read!.openingCash)).toBe(950);
  });

  it("saving a draft creates no submission and no financial effects", async () => {
    const { id, tenant } = await fixture({
      suffix: "no-effects",
      priorClose: { cash: 1000, float: 0 },
    });

    await saveDailyAccount(id, formWith({ openingCash: "950" }));

    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("draft");
    expect(row.submittedAt).toBeNull();
    expect(await prisma.momoTransaction.count({ where: { dailyAccountId: id } })).toBe(0);
    expect(await prisma.contribution.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.withdrawal.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(
      await prisma.collectorRemittance.count({ where: { tenantId: tenant.id } })
    ).toBe(0);
  });

  it("a draft cannot be read or written by another tenant", async () => {
    const { id } = await fixture({
      suffix: "tenant",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(id, formWith({ openingCash: "950" }));

    const other = await createTestTenant({ momo: true, susu: false });
    const outsider = await makeAgent(other.id, (await prisma.location.create({
      data: { tenantId: other.id, name: "Other", code: "QA-OTHER" },
    })).id, "outsider");
    await setSession(outsider);

    expect(await getDailyAccountById(id)).toBeNull();
    const denied = await saveDailyAccount(id, formWith({ openingCash: "1" }));
    expect(denied.success).toBe(false);

    // The original figures are untouched.
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(Number(row.openingCash)).toBe(950);
  });
});

describe("Submit still enforces the opening-balance explanation", () => {
  it("blocks submission when the difference is unexplained", async () => {
    const { id } = await fixture({
      suffix: "submit-blocked",
      priorClose: { cash: 1000, float: 0 },
    });
    expect((await saveDailyAccount(id, formWith({ openingCash: "950" }))).success).toBe(
      true
    );

    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/opening balance/i);
    expect(blocked.error).toMatch(/Opening balances/i);

    // The draft is intact and still a draft.
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("draft");
    expect(Number(row.openingCash)).toBe(950);
  });

  it("blocks submission when the explanation is too short", async () => {
    const { id } = await fixture({
      suffix: "submit-short",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(
      id,
      formWith({ openingCash: "950", openingAdjustmentReason: "Short" })
    );

    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/at least 10 characters/i);
  });

  it("submits once the explanation is saved in the opening field", async () => {
    const { id } = await fixture({
      suffix: "submit-ok",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(
      id,
      formWith({
        openingCash: "950",
        closingCash: "1400",
        commission: "20",
        openingAdjustmentReason: VALID_REASON,
      })
    );

    expect((await submitDailyAccount(id)).success).toBe(true);

    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("submitted");
    expect(row.openingAdjustmentReason).toBe(VALID_REASON);
  });

  it("keeps the closing-shortage explanation as an independent rule", async () => {
    const { id } = await fixture({
      suffix: "shortage",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(
      id,
      formWith({
        openingCash: "1000",
        closingCash: "500",
        commission: "0",
        openingAdjustmentReason: VALID_REASON,
      })
    );

    const blocked = await submitDailyAccount(id);
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/shortage/i);

    await saveDailyAccount(
      id,
      formWith({
        openingCash: "1000",
        closingCash: "500",
        commission: "0",
        openingAdjustmentReason: VALID_REASON,
        reconciliationNote: SHORTAGE_NOTE,
      })
    );
    expect((await submitDailyAccount(id)).success).toBe(true);
  });

  it("does not invent a previous close when there is none", async () => {
    const { id } = await fixture({ suffix: "no-prior" });
    expect((await saveDailyAccount(id, formWith({ openingCash: "1000" }))).success).toBe(
      true
    );

    const read = await getDailyAccountById(id);
    expect(read!.openingDifference).toBeNull();
    expect((await submitDailyAccount(id)).success).toBe(true);
  });
});

describe("Opening comparison scope and duplicate protection", () => {
  it("compares only the same branch on an earlier date", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false });
    const branchA = await prisma.location.create({
      data: { tenantId: tenant.id, name: "Other Branch", code: "QA-SCOPE-A" },
    });
    const branchB = await prisma.location.create({
      data: { tenantId: tenant.id, name: "QA Branch", code: "QA-SCOPE-B" },
    });

    const agentA = await makeAgent(tenant.id, branchA.id, "scope-a");
    await setSession(agentA);
    const otherDay = await createDailyAccount(branchA.id, "2026-11-20");
    await prisma.dailyAccount.update({
      where: { id: (otherDay.data as { id: string }).id },
      data: { status: "submitted", closingCash: 5000 },
    });
    // A later date in the same branch must be ignored too.
    const laterDay = await createDailyAccount(branchA.id, "2026-11-22");
    await prisma.dailyAccount.update({
      where: { id: (laterDay.data as { id: string }).id },
      data: { status: "submitted", closingCash: 9000 },
    });

    const agentB = await makeAgent(tenant.id, branchB.id, "scope-b");
    await setSession(agentB);
    const today = await createDailyAccount(branchB.id, "2026-11-21");
    const id = (today.data as { id: string }).id;

    expect((await saveDailyAccount(id, formWith({ openingCash: "1000" }))).success).toBe(
      true
    );
    const read = await getDailyAccountById(id);
    expect(read!.openingDifference).toBeNull();
    expect((await submitDailyAccount(id)).success).toBe(true);
  });

  it("cannot create a duplicate financial effect through repeated submits", async () => {
    const { id, tenant } = await fixture({
      suffix: "duplicate",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(
      id,
      formWith({ openingCash: "1000", openingAdjustmentReason: VALID_REASON })
    );

    expect((await submitDailyAccount(id)).success).toBe(true);
    expect((await submitDailyAccount(id)).success).toBe(false);
    expect((await submitDailyAccount(id)).success).toBe(false);

    // Yesterday's submitted day plus today's, never a second copy of today.
    expect(await prisma.dailyAccount.count({ where: { tenantId: tenant.id } })).toBe(2);
    expect(await prisma.momoTransaction.count({ where: { dailyAccountId: id } })).toBe(0);
    const row = await prisma.dailyAccount.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("submitted");
  });
});

describe("Structured events for refusals", () => {
  /** The newest audit row for an action, with its JSON details parsed. */
  async function latestEvent(action: string) {
    const row = await prisma.auditLog.findFirst({
      where: { action },
      orderBy: { createdAt: "desc" },
    });
    expect(row).not.toBeNull();
    return {
      row: row!,
      details: JSON.parse(row!.details ?? "{}") as Record<string, unknown>,
    };
  }

  it("records a refused draft save with the rule, actor and branch", async () => {
    const { id, tenant, location, agent } = await fixture({
      suffix: "audit-draft",
      priorClose: { cash: 1000, float: 0 },
    });

    const refused = await saveDailyAccount(
      id,
      formWith({ openingCash: "950", closingCash: "-5" })
    );
    expect(refused.success).toBe(false);

    const { row, details } = await latestEvent("daily_account.draft_save_rejected");
    expect(row.userId).toBe(agent.id);
    expect(row.tenantId).toBe(tenant.id);
    expect(row.branchId).toBe(location.id);
    expect(row.entityId).toBe(id);
    expect(details.operation).toBe("draft_save");
    expect(details.outcome).toBe("rejected");
    expect(details.ruleId).toBe("invalid_input");
    expect(details.businessDate).toBe("2026-11-21");
    expect(typeof details.correlationId).toBe("string");
  });

  it("distinguishes a refused submission and names the opening-balance rule", async () => {
    const { id, tenant, location } = await fixture({
      suffix: "audit-submit",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(id, formWith({ openingCash: "950" }));

    expect((await submitDailyAccount(id)).success).toBe(false);

    const { row, details } = await latestEvent("daily_account.submission_rejected");
    expect(details.operation).toBe("submit");
    expect(details.ruleId).toBe("opening_balance_explanation_required");
    expect(row.tenantId).toBe(tenant.id);
    expect(row.branchId).toBe(location.id);

    // A refused draft save and a refused submission are different actions, so
    // monitoring can tell them apart.
    expect(
      await prisma.auditLog.count({
        where: { action: "daily_account.draft_save_rejected", entityId: id },
      })
    ).toBe(0);
  });

  it("records no money and no explanation text in a refusal event", async () => {
    const { id } = await fixture({
      suffix: "audit-nomoney",
      priorClose: { cash: 1000, float: 0 },
    });
    await saveDailyAccount(
      id,
      formWith({ openingCash: "950", openingAdjustmentReason: "Short" })
    );
    expect((await submitDailyAccount(id)).success).toBe(false);

    const { row, details } = await latestEvent("daily_account.submission_rejected");
    const serialised = JSON.stringify(details);
    expect(serialised).not.toMatch(/950|1000/);
    expect(serialised).not.toMatch(/Short/);
    expect(Object.keys(details).sort()).toEqual([
      "businessDate",
      "correlationId",
      "operation",
      "outcome",
      "ruleId",
    ]);
    expect(row.entityType).toBe("daily_account");
  });
});
