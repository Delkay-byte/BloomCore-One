/**
 * Trial activation is bound to the verified tenant session.
 *
 * A browser sends only a package code. Tenant, account and timestamps are
 * server values, and an expired trial blocks a new operational action.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { prisma, cleanDatabase, createTestAdmin, createTestTenant } from "./setup";

const { mockCookieStore } = vi.hoisted(() => ({ mockCookieStore: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => mockCookieStore.has(name) ? { name, value: mockCookieStore.get(name)! } : undefined,
    set: (name: string, value: string) => mockCookieStore.set(name, value),
    delete: (name: string) => mockCookieStore.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { startTrialAction } from "@/lib/actions/workspace-trial.actions";
import { grantExceptionalTrialAction } from "@/lib/actions/platform-trial.actions";
import { createLocation } from "@/lib/actions/location.actions";
import { getNotifications } from "@/lib/actions/notification.actions";
import { expireWorkspaceTrial } from "@/lib/billing/workspace-trial";

const JWT_SECRET = new TextEncoder().encode("test-secret-for-vitest");

async function setAdminSession(user: { id: string; email: string }) {
  const now = Math.floor(Date.now() / 1000);
  mockCookieStore.clear();
  mockCookieStore.set(
    "bik-admin-session",
    await new SignJWT({
      userId: user.id, email: user.email, fullName: "Trial Admin", role: "admin",
      modules: ["momo"], module: "admin", tokenVersion: 0, lastActivityAt: now,
    }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(now).setExpirationTime("1h").sign(JWT_SECRET)
  );
}

async function plan(code: string) {
  return prisma.zeliPlan.create({
    data: {
      code, name: "Starter", billingInterval: "month", price: 9900, currency: "GHS",
      status: "active", isPublic: true, locationLimit: 2, staffLimit: 5,
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  mockCookieStore.clear();
  delete process.env.MAACASH_DEMO_TENANT_CODES;
});

describe("trial server action", () => {
  it("uses the session tenant, not anything the browser could name", async () => {
    const p = await plan("action-plan");
    const first = await createTestTenant({ momo: true, susu: false, subscription: false });
    const second = await createTestTenant({ momo: true, susu: false, subscription: false });
    const firstAdmin = await createTestAdmin({ tenantId: first.id, subscription: false });
    const secondAdmin = await createTestAdmin({ tenantId: second.id, subscription: false });

    await setAdminSession(firstAdmin);
    expect(await startTrialAction(p.code)).toEqual({ success: true });
    await setAdminSession(secondAdmin);
    expect(await startTrialAction(p.code)).toEqual({ success: true });

    expect(await prisma.workspaceTrial.count({ where: { tenantId: first.id } })).toBe(1);
    expect(await prisma.workspaceTrial.count({ where: { tenantId: second.id } })).toBe(1);
  });

  it("rejects a second trial and blocks a new operational action after expiry", async () => {
    const p = await plan("action-expiry-plan");
    const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
    const admin = await createTestAdmin({ tenantId: tenant.id, subscription: false });
    await setAdminSession(admin);

    expect(await startTrialAction(p.code)).toEqual({ success: true });
    const second = await startTrialAction(p.code);
    expect(second.success).toBe(false);

    const trial = await prisma.workspaceTrial.findFirstOrThrow({ where: { tenantId: tenant.id } });
    await prisma.workspaceTrial.update({
      where: { id: trial.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    await expireWorkspaceTrial(trial.id);

    const form = new FormData();
    form.set("name", "Blocked Branch");
    await expect(createLocation(form)).rejects.toThrow(/REDIRECT:.*payment/);
    expect(await prisma.location.count({ where: { tenantId: tenant.id } })).toBe(0);

    await prisma.tenantNotification.create({
      data: {
        tenantId: tenant.id, audience: "tenant", kind: "system", severity: "critical",
        title: "Your free trial has ended", body: "Choose a package to resume operations.",
        href: "/admin/billing", dedupeKey: `trial-ended-${tenant.id}`,
      },
    });
    const feed = await getNotifications("tenant");
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0].href).toBe("/admin/billing");
  });

  it("refuses the privileged additional trial without a platform session", async () => {
    const tenant = await createTestTenant({ momo: true, susu: false, subscription: false });
    await expect(
      grantExceptionalTrialAction({ tenantId: tenant.id, planCode: "any", days: 14, reason: "Additional trial" })
    ).rejects.toThrow(/REDIRECT:\/platform\/login/);
    expect(await prisma.workspaceTrial.count({ where: { tenantId: tenant.id } })).toBe(0);
  });
});
