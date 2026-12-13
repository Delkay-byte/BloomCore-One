/**
 * PostgreSQL is the authority for entitlement terms.
 *
 * The permanent scope is the only one allowed to omit an end date, and it must
 * carry the platform operator identity and an active key. Ordinary grants must
 * stay between one and 365 days. These are database checks, not browser rules.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

async function fixture() {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
  const admin = await createTestAdmin({ tenantId: tenant.id, subscription: false });
  return { tenant, admin };
}

function insertSql(values: {
  id: string;
  tenantId: string;
  userId: string;
  scope: string;
  status?: string;
  effectiveTo: string;
  activeKey?: string | null;
  grantedByPlatformAdminId?: string | null;
  revokedAt?: string | null;
  revokedByPlatformAdminId?: string | null;
}) {
  return `INSERT INTO "AccountEntitlement"
    ("id","tenantId","userId","scope","status","reason","grantedByEmail",
     "grantedByPlatformAdminId","effectiveFrom","effectiveTo",
     "revokedAt","revokedByEmail","revokedByPlatformAdminId","revokeReason",
     "activeKey","createdAt","updatedAt")
    VALUES
    ('${values.id}','${values.tenantId}','${values.userId}','${values.scope}',
     '${values.status ?? "active"}','Constraint probe','operator@test.invalid',
     ${values.grantedByPlatformAdminId ? `'${values.grantedByPlatformAdminId}'` : "NULL"},
     CURRENT_TIMESTAMP, ${values.effectiveTo},
     ${values.revokedAt ?? "NULL"}, NULL,
     ${values.revokedByPlatformAdminId ? `'${values.revokedByPlatformAdminId}'` : "NULL"}, NULL,
     ${values.activeKey ? `'${values.activeKey}'` : "NULL"},
     CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("AccountEntitlement database constraints", () => {
  it("rejects a permanent owner row that carries an expiry", async () => {
    const { tenant, admin } = await fixture();
    await expect(
      prisma.$executeRawUnsafe(
        insertSql({
          id: "probe-owner-expiry",
          tenantId: tenant.id,
          userId: admin.id,
          scope: "owner_acceptance",
          effectiveTo: "CURRENT_TIMESTAMP + interval '30 days'",
          activeKey: `${admin.id}:${tenant.id}:owner_acceptance`,
          grantedByPlatformAdminId: "synthetic-operator",
        })
      )
    ).rejects.toThrow();
  });

  it("rejects an ordinary row with no expiry", async () => {
    const { tenant, admin } = await fixture();
    await expect(
      prisma.$executeRawUnsafe(
        insertSql({
          id: "probe-ordinary-null",
          tenantId: tenant.id,
          userId: admin.id,
          scope: "subscription_exempt",
          effectiveTo: "NULL",
        })
      )
    ).rejects.toThrow();
  });

  it("rejects an ordinary row longer than 365 days", async () => {
    const { tenant, admin } = await fixture();
    await expect(
      prisma.$executeRawUnsafe(
        insertSql({
          id: "probe-ordinary-long",
          tenantId: tenant.id,
          userId: admin.id,
          scope: "subscription_exempt",
          effectiveTo: "CURRENT_TIMESTAMP + interval '400 days'",
        })
      )
    ).rejects.toThrow();
  });

  it("rejects a permanent row without the operator identity or active key", async () => {
    const { tenant, admin } = await fixture();
    for (const probe of [
      { id: "probe-no-operator", activeKey: `${admin.id}:${tenant.id}:owner_acceptance`, grantedByPlatformAdminId: null },
      { id: "probe-no-key", activeKey: null, grantedByPlatformAdminId: "synthetic-operator" },
    ]) {
      await expect(
        prisma.$executeRawUnsafe(
          insertSql({
            tenantId: tenant.id,
            userId: admin.id,
            scope: "owner_acceptance",
            effectiveTo: "NULL",
            ...probe,
          })
        )
      ).rejects.toThrow();
    }
  });

  it("accepts one valid permanent row and rejects a second active key", async () => {
    const { tenant, admin } = await fixture();
    const key = `${admin.id}:${tenant.id}:owner_acceptance`;
    await prisma.$executeRawUnsafe(
      insertSql({
        id: "probe-valid-owner",
        tenantId: tenant.id,
        userId: admin.id,
        scope: "owner_acceptance",
        effectiveTo: "NULL",
        activeKey: key,
        grantedByPlatformAdminId: "synthetic-operator",
      })
    );
    await expect(
      prisma.$executeRawUnsafe(
        insertSql({
          id: "probe-duplicate-key",
          tenantId: tenant.id,
          userId: admin.id,
          scope: "owner_acceptance",
          effectiveTo: "NULL",
          activeKey: key,
          grantedByPlatformAdminId: "synthetic-operator",
        })
      )
    ).rejects.toThrow();
  });
});
