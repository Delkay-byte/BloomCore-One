/**
 * PostgreSQL integration coverage for the MaaCash 3.0 corrective changes.
 *
 * The unit suite runs on SQLite, so these tests exercise the real PostgreSQL
 * schema produced by `prisma migrate deploy`: the exemption columns and their
 * lookup index, the customer privacy acceptance table with its unique key and
 * cascade foreign key, the platform audit trail, and server-generated location
 * codes under the tenant-scoped unique constraint (including concurrent
 * allocation).
 *
 * Safety: `tests/pg-setup.ts` refuses anything that is not an explicitly
 * confirmed, loopback, disposable `maacash_test*` database.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "@/lib/prisma-client";

const { platformHolder } = vi.hoisted(() => ({
  platformHolder: { current: null as null | Record<string, unknown> },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ host: "localhost:3000" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/tenant", () => ({
  requireTenantAdmin: async () => null,
  requireTenantAdminMomo: async () => null,
}));
vi.mock("@/lib/platform-auth", () => ({
  requirePlatformAdmin: async () => {
    if (!platformHolder.current) throw new Error("Not authenticated");
    return platformHolder.current;
  },
}));
vi.mock("@/lib/security/rate-limit", () => ({
  consumeRateLimit: async () => ({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 }),
  retryAfterSeconds: () => 1,
}));

import { prisma, cleanDatabase } from "./pg-setup";
import { setTenantSubscriptionExemption } from "@/lib/actions/platform.actions";
import { isSubscriptionExempt, loadSubscriptionExemption } from "@/lib/billing/exemption";
import {
  generateUniqueLocationCode,
  isUniqueConstraintError,
} from "@/lib/location-code";

const PG_URL = process.env.PG_DATABASE_URL as string;
const secondary = createPrismaClient(PG_URL);

async function reset() {
  await prisma.customerPrivacyNoticeAcceptance.deleteMany();
  await prisma.riskPrivacyAccess.deleteMany();
  await prisma.participationAgreement.deleteMany();
  await cleanDatabase();
}

async function makeTenant(code: string, name: string) {
  return prisma.businessTenant.create({
    data: { code, name, status: "ACTIVE", onboardingStatus: "COMPLETED" },
  });
}

beforeEach(async () => {
  platformHolder.current = null;
  await reset();
});

afterAll(async () => {
  await secondary.$disconnect();
});

describe("PostgreSQL — corrective migrations", () => {
  it("adds the exemption columns with a default and a lookup index", async () => {
    const columns = await prisma.$queryRaw<
      Array<{ column_name: string; is_nullable: string; column_default: string | null }>
    >`
      SELECT column_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'BusinessTenant'
        AND column_name IN (
          'subscriptionExempt',
          'subscriptionExemptionKind',
          'subscriptionExemptionReason',
          'subscriptionExemptionGrantedAt',
          'subscriptionExemptionGrantedBy'
        )
      ORDER BY column_name
    `;
    expect(columns.map((row) => row.column_name)).toEqual([
      "subscriptionExempt",
      "subscriptionExemptionGrantedAt",
      "subscriptionExemptionGrantedBy",
      "subscriptionExemptionKind",
      "subscriptionExemptionReason",
    ]);
    const exempt = columns.find((row) => row.column_name === "subscriptionExempt")!;
    expect(exempt.is_nullable).toBe("NO");
    expect(exempt.column_default).toBe("false");
    // Metadata columns stay nullable: an ordinary tenant carries no exemption data.
    for (const name of [
      "subscriptionExemptionKind",
      "subscriptionExemptionReason",
      "subscriptionExemptionGrantedAt",
      "subscriptionExemptionGrantedBy",
    ]) {
      expect(columns.find((row) => row.column_name === name)!.is_nullable).toBe("YES");
    }

    const index = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = 'BusinessTenant_subscriptionExempt_idx'
    `;
    expect(index).toHaveLength(1);
  });

  it("creates the acceptance table with its unique key, indexes and cascade foreign key", async () => {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'CustomerPrivacyNoticeAcceptance'
    `;
    expect(columns.map((row) => row.column_name).sort()).toEqual(
      [
        "acceptedAt",
        "customerId",
        "documentPath",
        "documentSha256",
        "id",
        "ipHash",
        "noticeTitle",
        "noticeVersion",
        "tenantId",
        "userAgentHash",
      ].sort()
    );

    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'CustomerPrivacyNoticeAcceptance'
    `;
    const names = indexes.map((row) => row.indexname);
    expect(names).toContain("CustomerPrivacyNoticeAcceptance_customerId_noticeVersion_key");
    expect(names).toContain("CustomerPrivacyNoticeAcceptance_tenantId_idx");
    expect(names).toContain("CustomerPrivacyNoticeAcceptance_noticeVersion_idx");

    const foreignKey = await prisma.$queryRaw<Array<{ confdeltype: string; column_name: string }>>`
      SELECT c.confdeltype::text AS confdeltype, a.attname AS column_name
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.conname = 'CustomerPrivacyNoticeAcceptance_customerId_fkey'
    `;
    expect(foreignKey).toHaveLength(1);
    expect(foreignKey[0].column_name).toBe("customerId");
    // 'c' is ON DELETE CASCADE.
    expect(foreignKey[0].confdeltype).toBe("c");
  });
});

describe("PostgreSQL — subscription exemption", () => {
  it("persists a tenant-scoped exemption without creating a subscription or payment", async () => {
    const exempt = await makeTenant("PG-EXEMPT", "Exempt Tenant");
    const ordinary = await makeTenant("PG-ORDINARY", "Ordinary Tenant");
    const grantedAt = new Date();

    await prisma.businessTenant.update({
      where: { id: exempt.id },
      data: {
        subscriptionExempt: true,
        subscriptionExemptionKind: "internal_testing",
        subscriptionExemptionReason: "Integration test exemption",
        subscriptionExemptionGrantedAt: grantedAt,
        subscriptionExemptionGrantedBy: "platform-test-admin",
      },
    });

    const loaded = await loadSubscriptionExemption(exempt.id);
    expect(loaded.active).toBe(true);
    expect(loaded.kind).toBe("internal_testing");
    expect(loaded.reason).toBe("Integration test exemption");
    expect(loaded.grantedBy).toBe("platform-test-admin");
    expect(loaded.grantedAt).toBe(grantedAt.toISOString());

    // Another tenant never inherits the exemption.
    expect(await isSubscriptionExempt(ordinary.id)).toBe(false);
    const ordinaryRow = await prisma.businessTenant.findUnique({
      where: { id: ordinary.id },
      select: { subscriptionExempt: true, subscriptionExemptionKind: true },
    });
    expect(ordinaryRow).toEqual({ subscriptionExempt: false, subscriptionExemptionKind: null });

    // The property survives a separate connection, so it is storage, not state.
    const fromSecondConnection = await secondary.businessTenant.findUnique({
      where: { id: exempt.id },
      select: { subscriptionExempt: true, subscriptionExemptionKind: true },
    });
    expect(fromSecondConnection).toEqual({
      subscriptionExempt: true,
      subscriptionExemptionKind: "internal_testing",
    });

    // An exemption is not a payment and does not activate a plan.
    expect(await prisma.zeliSubscription.count({ where: { tenantId: exempt.id } })).toBe(0);
    expect(await prisma.zeliEntitlement.count({ where: { tenantId: exempt.id } })).toBe(0);
  });

  it("ignores an exemption kind outside the platform allowlist", async () => {
    const tenant = await makeTenant("PG-KIND", "Kind Tenant");
    await prisma.businessTenant.update({
      where: { id: tenant.id },
      data: { subscriptionExempt: true, subscriptionExemptionKind: "free_forever" },
    });
    const loaded = await loadSubscriptionExemption(tenant.id);
    expect(loaded.active).toBe(true);
    expect(loaded.kind).toBeNull();
  });

  it("records an audited before/after grant and keeps the history on revoke", async () => {
    const tenant = await makeTenant("PG-AUDIT", "Audit Tenant");
    // The audit row carries a real foreign key to the acting platform account.
    const platformAdmin = await prisma.platformSuperAdmin.create({
      data: {
        email: "pg-audit@platform.test",
        fullName: "PG Audit Operator",
        passwordHash: "unused",
        status: "active",
      },
    });
    platformHolder.current = {
      adminId: platformAdmin.id,
      email: platformAdmin.email,
      forcePasswordReset: false,
    };

    const grant = await setTenantSubscriptionExemption(tenant.id, {
      exempt: true,
      kind: "internal_demonstration",
      reason: "Integration test grant",
    });
    expect(grant.success).toBe(true);

    const rows = await prisma.platformAuditLog.findMany({ where: { tenantId: tenant.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("tenant.subscription_exemption_changed");
    expect(JSON.parse(rows[0].details ?? "{}")).toEqual({
      before: { exempt: false, kind: null },
      after: { exempt: true, kind: "internal_demonstration" },
    });

    const stored = await prisma.businessTenant.findUnique({
      where: { id: tenant.id },
      select: {
        subscriptionExempt: true,
        subscriptionExemptionKind: true,
        subscriptionExemptionGrantedBy: true,
      },
    });
    expect(stored).toEqual({
      subscriptionExempt: true,
      subscriptionExemptionKind: "internal_demonstration",
      subscriptionExemptionGrantedBy: platformAdmin.id,
    });

    const revoke = await setTenantSubscriptionExemption(tenant.id, {
      exempt: false,
      reason: "Integration test revoke",
    });
    expect(revoke.success).toBe(true);
    expect(await isSubscriptionExempt(tenant.id)).toBe(false);
    // Revocation appends evidence; it never rewrites the grant entry.
    expect(await prisma.platformAuditLog.count({ where: { tenantId: tenant.id } })).toBe(2);
  });
});

describe("PostgreSQL — customer privacy notice acceptance", () => {
  it("stores versioned acceptance, rejects a duplicate and cascades with the customer", async () => {
    const tenant = await makeTenant("PG-PRIVACY", "Privacy Tenant");
    const customer = await prisma.customer.create({
      data: {
        tenantId: tenant.id,
        customerId: "PG-C-PRIV-1",
        fullName: "PG Privacy Customer",
        phone: "+233200900001",
        status: "active",
        portalEnabled: true,
      },
    });
    const base = {
      tenantId: tenant.id,
      customerId: customer.id,
      noticeVersion: "2026.1",
      noticeTitle: "MaaCash Customer Privacy Notice",
      documentPath: "/privacy",
      documentSha256: "a".repeat(64),
      ipHash: "b".repeat(64),
      userAgentHash: "c".repeat(64),
    };

    const first = await prisma.customerPrivacyNoticeAcceptance.create({ data: base });
    expect(first.acceptedAt).toBeInstanceOf(Date);
    expect(first.documentPath).toBe("/privacy");
    expect(first.documentSha256).toBe("a".repeat(64));

    await expect(
      prisma.customerPrivacyNoticeAcceptance.create({ data: base })
    ).rejects.toMatchObject({ code: "P2002" });

    // A new notice version is a separate, additional record.
    await prisma.customerPrivacyNoticeAcceptance.create({
      data: { ...base, noticeVersion: "2026.2" },
    });
    const secondConnectionRows = await secondary.customerPrivacyNoticeAcceptance.findMany({
      where: { customerId: customer.id },
      orderBy: { noticeVersion: "asc" },
      select: { noticeVersion: true },
    });
    expect(secondConnectionRows.map((row) => row.noticeVersion)).toEqual(["2026.1", "2026.2"]);

    await prisma.customer.delete({ where: { id: customer.id } });
    expect(
      await prisma.customerPrivacyNoticeAcceptance.count({ where: { customerId: customer.id } })
    ).toBe(0);
  });

  it("scopes acceptance records by tenant", async () => {
    const tenantA = await makeTenant("PG-SCOPE-A", "Scope A");
    const tenantB = await makeTenant("PG-SCOPE-B", "Scope B");
    const customer = await prisma.customer.create({
      data: {
        tenantId: tenantA.id,
        customerId: "PG-C-SCOPE",
        fullName: "Scoped Customer",
        phone: "+233200900002",
        status: "active",
        portalEnabled: true,
      },
    });
    await prisma.customerPrivacyNoticeAcceptance.create({
      data: {
        tenantId: tenantA.id,
        customerId: customer.id,
        noticeVersion: "2026.1",
        noticeTitle: "MaaCash Customer Privacy Notice",
        documentPath: "/privacy",
        documentSha256: "d".repeat(64),
      },
    });

    expect(
      await prisma.customerPrivacyNoticeAcceptance.count({ where: { tenantId: tenantA.id } })
    ).toBe(1);
    expect(
      await prisma.customerPrivacyNoticeAcceptance.count({ where: { tenantId: tenantB.id } })
    ).toBe(0);
  });
});

describe("PostgreSQL — location codes", () => {
  it("leaves code uniqueness to the database, scoped per tenant", async () => {
    const tenantA = await makeTenant("PG-LOC-A", "Location A");
    const tenantB = await makeTenant("PG-LOC-B", "Location B");

    await prisma.location.create({
      data: { tenantId: tenantA.id, name: "First", code: "LOC-DUPTST" },
    });
    await expect(
      prisma.location.create({ data: { tenantId: tenantA.id, name: "Second", code: "LOC-DUPTST" } })
    ).rejects.toMatchObject({ code: "P2002" });

    const otherTenant = await prisma.location.create({
      data: { tenantId: tenantB.id, name: "Other tenant", code: "LOC-DUPTST" },
    });
    expect(otherTenant.code).toBe("LOC-DUPTST");
  });

  it("does not rewrite a code on update and leaves no row when creation fails", async () => {
    const tenant = await makeTenant("PG-LOC-UPD", "Update Tenant");
    const location = await prisma.location.create({
      data: { tenantId: tenant.id, name: "Original", code: "LOC-KEEPME" },
    });

    const updated = await prisma.location.update({
      where: { id: location.id },
      data: { name: "Renamed", status: "inactive" },
    });
    expect(updated.code).toBe("LOC-KEEPME");

    // A tenant foreign-key failure must not leave a partially created location.
    await expect(
      prisma.location.create({
        data: { tenantId: "missing-tenant", name: "Orphan", code: "LOC-ORPHAN" },
      })
    ).rejects.toBeTruthy();
    expect(await prisma.location.count({ where: { code: "LOC-ORPHAN" } })).toBe(0);
  });

  it("allocates unique codes under concurrent creation with collision retries", async () => {
    const tenant = await makeTenant("PG-LOC-CONC", "Concurrent Tenant");
    const total = 8;

    const allocate = async (index: number) => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = await generateUniqueLocationCode(async (candidate) =>
          Boolean(
            await prisma.location.findFirst({
              where: { tenantId: tenant.id, code: candidate },
              select: { id: true },
            })
          )
        );
        try {
          return await prisma.location.create({
            data: { tenantId: tenant.id, name: `Concurrent ${index}`, code },
          });
        } catch (error) {
          if (isUniqueConstraintError(error) && attempt < 5) continue;
          throw error;
        }
      }
      throw new Error("Unable to allocate a unique location code");
    };

    const created = await Promise.all(Array.from({ length: total }, (_, index) => allocate(index)));
    const codes = created.map((row) => row.code);
    expect(new Set(codes).size).toBe(total);
    for (const code of codes) {
      expect(code).toMatch(/^LOC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    }
    expect(await prisma.location.count({ where: { tenantId: tenant.id } })).toBe(total);
  });
});
