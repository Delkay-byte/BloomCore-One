/**
 * Permanent owner acceptance entitlement.
 *
 * The exception is one verified administrator in one exact tenant. It has no
 * automatic expiry, cannot reopen a closed workspace, and is revoked only by a
 * platform superadmin with the grant history preserved.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";
import {
  grantOwnerAcceptance,
  revokeOwnerAcceptance,
} from "@/lib/billing/owner-entitlements";
import {
  grantAccountEntitlement,
  activeAccountEntitlement,
  OWNER_ACCEPTANCE_SCOPE,
} from "@/lib/billing/test-entitlements";
import { resolveActorSubscriptionAccess } from "@/lib/billing/access";

async function operator() {
  const row = await prisma.platformSuperAdmin.create({
    data: {
      email: `operator-${Date.now()}-${Math.random().toString(36).slice(2)}@test.invalid`,
      fullName: "Synthetic Operator",
      passwordHash: "not-a-real-hash",
      status: "active",
    },
  });
  return { adminId: row.id, email: row.email };
}

async function unpaidWorkspace() {
  const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
  const owner = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
  return { tenant, owner };
}

beforeEach(async () => {
  await cleanDatabase();
  delete process.env.MAACASH_DEMO_TENANT_CODES;
});

describe("permanent owner acceptance grant", () => {
  it("is permanent, scoped to the exact account and tenant, and opens access", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const op = await operator();

    const granted = await grantOwnerAcceptance({
      tenantId: tenant.id,
      beneficiaryUserId: owner.id,
      operator: op,
      reason: "Owner acceptance testing of MaaCash",
    });
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;
    expect(granted.entitlement.scope).toBe(OWNER_ACCEPTANCE_SCOPE);
    expect(granted.entitlement.effectiveTo).toBeNull();
    expect(granted.entitlement.grantedByPlatformAdminId).toBe(op.adminId);

    const access = await resolveActorSubscriptionAccess(tenant.id, owner.id);
    expect(access.operable).toBe(true);
    expect(access.reason).toBe("owner_test_exempt");
    expect(access.detail).toMatch(/permanently authorised/i);
  });

  it("does not extend to another administrator or an agent in the same business", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const colleague = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
    const agent = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `agent-${Date.now()}@test.invalid`,
        fullName: "Agent",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
      },
    });
    await grantOwnerAcceptance({
      tenantId: tenant.id,
      beneficiaryUserId: owner.id,
      operator: await operator(),
      reason: "Owner acceptance testing",
    });

    for (const other of [colleague, agent]) {
      const access = await resolveActorSubscriptionAccess(tenant.id, other.id);
      expect(access.operable).toBe(false);
      expect(access.reason).not.toBe("owner_test_exempt");
    }
  });

  it("refuses an agent, a tenant mismatch and a closed workspace", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const otherTenant = await createTestTenant({ momo: true, susu: false, subscription: false });
    const op = await operator();
    const agent = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `agent-refused-${Date.now()}@test.invalid`,
        fullName: "Agent",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
      },
    });

    expect((await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: agent.id, operator: op, reason: "Should be refused",
    })).ok).toBe(false);

    expect((await grantOwnerAcceptance({
      tenantId: otherTenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Wrong workspace",
    })).ok).toBe(false);

    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { status: "SUSPENDED" } });
    expect((await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Closed workspace",
    })).ok).toBe(false);
  });

  it("cannot reopen a workspace that is closed after a grant exists", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    await grantOwnerAcceptance({
      tenantId: tenant.id,
      beneficiaryUserId: owner.id,
      operator: await operator(),
      reason: "Owner acceptance testing",
    });
    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { status: "SUSPENDED" } });

    const access = await resolveActorSubscriptionAccess(tenant.id, owner.id);
    expect(access.operable).toBe(false);
    expect(access.reason).toBe("tenant_unavailable");
  });

  it("is idempotent and enforces one active permanent grant", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const op = await operator();
    const first = await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Owner acceptance testing",
    });
    const second = await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Owner acceptance testing again",
    });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.entitlement.id).toBe(first.entitlement.id);
      expect(second.created).toBe(false);
    }
    expect(await prisma.accountEntitlement.count({
      where: { scope: OWNER_ACCEPTANCE_SCOPE, status: "active" },
    })).toBe(1);
  });

  it("preserves grant history when revoked and immediately closes access", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const op = await operator();
    const granted = await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Owner acceptance testing",
    });
    if (!granted.ok) throw new Error("grant failed");

    const revoked = await revokeOwnerAcceptance({
      entitlementId: granted.entitlement.id,
      operator: op,
      reason: "Acceptance testing finished",
    });
    expect(revoked.ok).toBe(true);

    const row = await prisma.accountEntitlement.findUniqueOrThrow({ where: { id: granted.entitlement.id } });
    expect(row.status).toBe("revoked");
    expect(row.effectiveTo).toBeNull();
    expect(row.grantedByPlatformAdminId).toBe(op.adminId);
    expect(row.revokedByPlatformAdminId).toBe(op.adminId);
    expect(row.revokeReason).toContain("finished");
    expect(row.activeKey).toBeNull();

    const access = await resolveActorSubscriptionAccess(tenant.id, owner.id);
    expect(access.operable).toBe(false);
  });

  it("writes platform audit evidence for both grant and revocation", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    const op = await operator();
    const granted = await grantOwnerAcceptance({
      tenantId: tenant.id, beneficiaryUserId: owner.id, operator: op, reason: "Owner acceptance testing",
    });
    if (!granted.ok) throw new Error("grant failed");
    await revokeOwnerAcceptance({
      entitlementId: granted.entitlement.id, operator: op, reason: "Acceptance testing finished",
    });

    const rows = await prisma.platformAuditLog.findMany({
      where: { entityId: granted.entitlement.id },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((row) => row.action)).toEqual([
      "account.owner_acceptance_granted",
      "account.owner_acceptance_revoked",
    ]);
    expect(rows.every((row) => row.actorId === op.adminId)).toBe(true);
    expect(rows[1].entityId).toBe(granted.entitlement.id);
  });
});

describe("ordinary time-bound entitlement is unchanged", () => {
  it("still requires a term between 1 and 365 days", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    for (const days of [0, -1, 366, 1.5]) {
      const result = await grantAccountEntitlement({
        userId: owner.id,
        reason: "Owner acceptance testing",
        grantedByEmail: "operator@test.invalid",
        days,
      });
      expect(result.ok).toBe(false);
    }
    const valid = await grantAccountEntitlement({
      userId: owner.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "operator@test.invalid",
      days: 30,
    });
    expect(valid.ok).toBe(true);
    expect(valid.entitlement!.effectiveTo).not.toBeNull();
    expect(await prisma.accountEntitlement.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("does not honour a malformed ordinary row with no expiry", async () => {
    const { tenant, owner } = await unpaidWorkspace();
    await prisma.accountEntitlement.create({
      data: {
        tenantId: tenant.id,
        userId: owner.id,
        scope: "subscription_exempt",
        status: "active",
        reason: "Directly inserted malformed row",
        grantedByEmail: "operator@test.invalid",
        effectiveFrom: new Date(Date.now() - 1000),
        effectiveTo: null,
      },
    });
    expect(await activeAccountEntitlement(owner.id, tenant.id)).toBeNull();
  });
});
