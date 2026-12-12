/**
 * Account-scoped test entitlement.
 *
 * The reported symptom was an owner account that could not create a location
 * because the business had no live package. The fix must not become a hole: one
 * explicitly authorised account is exempt, every other account — including a
 * colleague in the same business — stays on the ordinary package rules, and no
 * browser input can select the exception.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant, seedActiveSubscription } from "./setup";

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

import { createLocation } from "@/lib/actions/location.actions";
import { resolveActorSubscriptionAccess, resolveSubscriptionAccess } from "@/lib/billing/access";
import {
  activeAccountEntitlement,
  grantAccountEntitlement,
  revokeAccountEntitlement,
} from "@/lib/billing/test-entitlements";
import { checkPackageLimit } from "@/lib/pricing/limits";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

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

function locationForm(name: string, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set("name", name);
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  return form;
}

async function unpaidTenant(name: string) {
  return createTestTenant({ momo: true, susu: false, name, subscription: false });
}

beforeEach(async () => {
  await cleanDatabase();
  delete process.env.MAACASH_DEMO_TENANT_CODES;
});

describe("diagnosis: an unpaid owner account is blocked", () => {
  it("redirects to Billing & Plan before the fix", async () => {
    const tenant = await unpaidTenant("Unpaid Owner");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
    await setAdminSession(admin);

    await expect(createLocation(locationForm("Accra"))).rejects.toThrow(/REDIRECT:.*payment/);
    expect(await prisma.location.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("reports the billing state as the reason, not a lost session", async () => {
    const tenant = await unpaidTenant("Unpaid Owner");
    const access = await resolveSubscriptionAccess(tenant.id);
    expect(access.operable).toBe(false);
    expect(access.reason).toBe("pending_payment");
    expect(access.billingRequired).toBe(true);
  });
});

describe("granting the exception", () => {
  it("lets the authorised account create a location", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    const granted = await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing of the MaaCash location flow",
      grantedByEmail: "owner@bikprestige.com",
      days: 30,
    });
    expect(granted.ok).toBe(true);

    await setAdminSession(admin);
    const result = await createLocation(locationForm("Owner Branch"));
    expect(result.success).toBe(true);
    expect(await prisma.location.count({ where: { tenantId: tenant.id } })).toBe(1);
  });

  it("changes no subscription record and creates no payment", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });

    expect(await prisma.zeliSubscription.count({ where: { tenantId: tenant.id } })).toBe(0);
    expect(await prisma.manualSubscriptionPayment.count({ where: { tenantId: tenant.id } })).toBe(0);
  });

  it("is idempotent and refuses an account that is not an administrator", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    const first = await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });
    const second = await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });
    expect(first.entitlement!.id).toBe(second.entitlement!.id);
    expect(await prisma.accountEntitlement.count()).toBe(1);

    const worker = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        email: `not-admin-${Date.now()}@test.invalid`,
        fullName: "Not Admin",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
      },
    });
    const refused = await grantAccountEntitlement({
      userId: worker.id,
      reason: "Should not be allowed",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });
    expect(refused.ok).toBe(false);
  });

  it("records who authorised it and why", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing of location creation",
      grantedByEmail: "owner@bikprestige.com",
      days: 14,
    });

    const row = await prisma.accountEntitlement.findFirstOrThrow({ where: { userId: admin.id } });
    expect(row.grantedByEmail).toBe("owner@bikprestige.com");
    expect(row.reason).toContain("Owner acceptance");
    expect(row.status).toBe("active");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "account.entitlement_granted", entityId: row.id },
    });
    expect(audit).not.toBeNull();
    expect(JSON.parse(audit!.details ?? "{}").grantedByEmail).toBe("owner@bikprestige.com");
  });
});

describe("the exception stays narrow", () => {
  it("does not extend to a colleague in the same business", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const owner = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
    const colleague = await createTestAdmin({
      tenantId: tenant.id,
      momo: true,
      susu: false,
      subscription: false,
    });

    await grantAccountEntitlement({
      userId: owner.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });

    const ownerAccess = await resolveActorSubscriptionAccess(tenant.id, owner.id);
    expect(ownerAccess.operable).toBe(true);
    expect(ownerAccess.reason).toBe("owner_test_exempt");

    const colleagueAccess = await resolveActorSubscriptionAccess(tenant.id, colleague.id);
    expect(colleagueAccess.operable).toBe(false);
    expect(colleagueAccess.reason).toBe("pending_payment");

    await setAdminSession(colleague);
    await expect(createLocation(locationForm("Colleague Branch"))).rejects.toThrow(
      /REDIRECT:.*payment/
    );
  });

  it("cannot be selected by anything the browser sends", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const owner = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
    const outsider = await createTestAdmin({
      tenantId: tenant.id,
      momo: true,
      susu: false,
      subscription: false,
    });

    await grantAccountEntitlement({
      userId: owner.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });

    // The blocked account posts the owner's email, a tenant code and a flag.
    await setAdminSession(outsider);
    await expect(
      createLocation(
        locationForm("Spoofed Branch", {
          email: owner.email,
          userId: owner.id,
          entitlement: "subscription_exempt",
          tenantId: tenant.id,
        })
      )
    ).rejects.toThrow(/REDIRECT:.*payment/);
  });

  it("stops working when the grant expires", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    const now = new Date();
    await grantAccountEntitlement({
      userId: admin.id,
      reason: "Short acceptance window",
      grantedByEmail: "owner@bikprestige.com",
      days: 1,
      now,
    });

    // One day later the row is still active but outside its window.
    const later = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    expect(await activeAccountEntitlement(admin.id, tenant.id, later)).toBeNull();
    const access = await resolveActorSubscriptionAccess(tenant.id, admin.id, later);
    expect(access.operable).toBe(false);
  });

  it("stops working when the grant is revoked", async () => {
    const tenant = await unpaidTenant("Owner Test");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });

    const granted = await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });

    await revokeAccountEntitlement({
      entitlementId: granted.entitlement!.id,
      revokedByEmail: "owner@bikprestige.com",
      reason: "Testing finished",
    });

    expect(await activeAccountEntitlement(admin.id, tenant.id)).toBeNull();
    await setAdminSession(admin);
    await expect(createLocation(locationForm("After Revoke"))).rejects.toThrow(
      /REDIRECT:.*payment/
    );
  });

  it("does not override a closed business workspace", async () => {
    const tenant = await unpaidTenant("Closed Business");
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false, subscription: false });
    await grantAccountEntitlement({
      userId: admin.id,
      reason: "Owner acceptance testing",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });
    await prisma.businessTenant.update({ where: { id: tenant.id }, data: { status: "SUSPENDED" } });

    const access = await resolveActorSubscriptionAccess(tenant.id, admin.id);
    expect(access.operable).toBe(false);
    expect(access.reason).toBe("tenant_unavailable");
  });
});

describe("package limits for ordinary customers", () => {
  it("keeps the location limit for a paid tenant and lifts it only for the entitled account", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false, name: "Paying Business" });
    const owner = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    const colleague = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });

    const subscription = await prisma.zeliSubscription.findFirstOrThrow({
      where: { tenantId: tenant.id },
      select: { planId: true },
    });
    await prisma.zeliPlan.update({
      where: { id: subscription.planId },
      data: { locationLimit: 1 },
    });
    await prisma.location.create({
      data: { tenantId: tenant.id, name: "Only Branch", code: "LOC-ONLY01" },
    });

    const ordinary = await checkPackageLimit(tenant.id, "locations", { userId: colleague.id });
    expect(ordinary.allowed).toBe(false);
    expect(ordinary.reason).toBe("limit_reached");

    await grantAccountEntitlement({
      userId: owner.id,
      reason: "Owner acceptance testing on a paid package",
      grantedByEmail: "owner@bikprestige.com",
      days: 7,
    });
    const entitled = await checkPackageLimit(tenant.id, "locations", { userId: owner.id });
    expect(entitled.allowed).toBe(true);
    expect(entitled.accountEntitlement).toBe(true);

    // And the enforcement point agrees with the check.
    await setAdminSession(colleague);
    const blocked = await createLocation(locationForm("Second Branch"));
    expect(blocked.success).toBe(false);
    expect(blocked.error).toMatch(/allows 1 active location/i);
  });

  it("leaves a fully paid tenant's creation path untouched", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false, name: "Paying Business" });
    const admin = await createTestAdmin({ tenantId: tenant.id, momo: true, susu: false });
    await setAdminSession(admin);

    const result = await createLocation(locationForm("New Branch"));
    expect(result.success).toBe(true);
    expect(await prisma.accountEntitlement.count()).toBe(0);
  });
});

describe("demo workspace exemption is unchanged", () => {
  it("still exempts a configured tenant code and nothing else", async () => {
    const tenant = await unpaidTenant("Demo Workspace");
    process.env.MAACASH_DEMO_TENANT_CODES = tenant.code;
    const access = await resolveSubscriptionAccess(tenant.id);
    expect(access.reason).toBe("demo_exempt");
    expect(access.operable).toBe(true);
  });
});
