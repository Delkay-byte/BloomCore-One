import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";

/**
 * Madave — the owner-designated demonstration tenant.
 *
 * The exemption is a deployment configuration: `MAACASH_DEMO_TENANT_CODES`
 * holds the canonical tenant CODE(S). It is matched server-side against the
 * immutable code assigned when the business was provisioned, so a tenant
 * cannot acquire it by renaming itself, an administrator cannot grant it, and
 * it survives logouts, restarts and deployments. The exemption opens
 * subscription gates and nothing else.
 */

const session = vi.hoisted(() => ({
  payload: null as null | Record<string, unknown>,
  current: true,
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

vi.mock("@/lib/auth", () => ({
  getAdminSession: async () =>
    session.current && session.payload?.module === "admin" ? session.payload : null,
  getMomoSession: async () =>
    session.current && session.payload?.module === "momo" ? session.payload : null,
  getSusuSession: async () =>
    session.current && session.payload?.module === "susu" ? session.payload : null,
  getCustomerSession: async () =>
    session.current && session.payload?.module === "customer" ? session.payload : null,
  isSessionCurrent: async () => session.current,
}));

import { resolveSubscriptionAccess } from "@/lib/billing/access";
import { requireTenantAdminWithSubscription } from "@/lib/tenant";

const DEMO_CODE = "MADAVE-DEMO-001";

function withDemoAllowlist(codes: string) {
  vi.stubEnv("MAACASH_DEMO_TENANT_CODES", codes);
}

async function tenantWithCode(code: string, status = "ACTIVE") {
  return prisma.businessTenant.create({
    data: {
      code,
      name: code === DEMO_CODE ? "Madave Enterprise (test)" : "Another Business",
      momoEnabled: true,
      susuEnabled: true,
      status,
      onboardingStatus: "COMPLETED",
    },
  });
}

async function adminFor(tenantId: string) {
  const user = await prisma.user.create({
    data: {
      tenantId,
      email: `admin-${Math.random().toString(36).slice(2, 8)}@example.com`,
      fullName: "Demo Admin",
      role: "admin",
      status: "active",
      passwordHash: "x",
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  session.payload = {
    userId: user.id,
    role: "admin",
    tenantId,
    module: "admin",
    tokenVersion: user.tokenVersion,
  };
  return user;
}

function redirectTargetOf(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => {
      throw new Error("expected a redirect, but the guard returned normally");
    },
    (error) => {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.startsWith("REDIRECT:")) throw error;
      return message.slice("REDIRECT:".length);
    }
  );
}

describe("Madave demonstration exemption", () => {
  beforeEach(async () => {
    await cleanDatabase();
    session.payload = null;
    session.current = true;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("grants the configured canonical tenant code a permanent exemption", async () => {
    withDemoAllowlist(DEMO_CODE);
    const t = await tenantWithCode(DEMO_CODE);
    await adminFor(t.id);
    // No subscription rows at all: the exemption alone opens operations.
    const access = await resolveSubscriptionAccess(t.id);
    expect(access.reason).toBe("demo_exempt");
    expect(access.operable).toBe(true);
    expect(access.billingRequired).toBe(false);
    expect(access.headline).toBe("Demonstration workspace");
  });

  it("does not fabricate a package or a payment for the demo tenant", async () => {
    withDemoAllowlist(DEMO_CODE);
    const t = await tenantWithCode(DEMO_CODE);
    await adminFor(t.id);
    await resolveSubscriptionAccess(t.id);
    await requireTenantAdminWithSubscription();
    const rows = await prisma.zeliSubscription.findMany({ where: { tenantId: t.id } });
    expect(rows).toHaveLength(0);
  });

  it("keeps the exemption across logout and login (it is server-side classification)", async () => {
    withDemoAllowlist(DEMO_CODE);
    const t = await tenantWithCode(DEMO_CODE);
    await adminFor(t.id);
    expect((await resolveSubscriptionAccess(t.id)).operable).toBe(true);
    session.payload = null; // signed out
    session.current = false;
    // The classification itself is unchanged: the next sign-in resolves the
    // same exemption for the same canonical tenant.
    expect((await resolveSubscriptionAccess(t.id)).reason).toBe("demo_exempt");
  });

  it("matches case-insensitively on the canonical code", async () => {
    withDemoAllowlist("madave-demo-001");
    const t = await tenantWithCode(DEMO_CODE);
    expect((await resolveSubscriptionAccess(t.id)).reason).toBe("demo_exempt");
  });

  it("never grants the exemption to another tenant", async () => {
    withDemoAllowlist(DEMO_CODE);
    const other = await tenantWithCode("OTHER-BIZ-001");
    const access = await resolveSubscriptionAccess(other.id);
    expect(access.reason).toBe("pending_payment");
    expect(access.operable).toBe(false);
  });

  it("does not match a tenant that merely renames itself to Madave", async () => {
    withDemoAllowlist(DEMO_CODE);
    // Same display name, different immutable code: no exemption.
    const impostor = await prisma.businessTenant.create({
      data: {
        code: "IMPOSTOR-001",
        name: "Madave Enterprise (test)",
        momoEnabled: true,
        susuEnabled: true,
        status: "ACTIVE",
        onboardingStatus: "COMPLETED",
      },
    });
    expect((await resolveSubscriptionAccess(impostor.id)).operable).toBe(false);
  });

  it("applies nothing when the allowlist is empty", async () => {
    withDemoAllowlist("");
    const t = await tenantWithCode(DEMO_CODE);
    const access = await resolveSubscriptionAccess(t.id);
    expect(access.reason).toBe("pending_payment");
    expect(access.operable).toBe(false);
  });

  it("overrides even expired or unusable package rows", async () => {
    withDemoAllowlist(DEMO_CODE);
    const plan = await prisma.zeliPlan.create({
      data: {
        code: `demo-${Math.random().toString(36).slice(2, 7)}`,
        name: "Expired plan",
        billingInterval: "month",
        price: 99,
        status: "active",
        isPublic: true,
      },
    });
    const t = await tenantWithCode(DEMO_CODE);
    await prisma.zeliSubscription.create({
      data: {
        tenantId: t.id,
        planId: plan.id,
        status: "expired",
        provider: "paystack",
        providerReference: `DEMO-${Math.random().toString(36).slice(2, 10)}`,
        amount: 99,
        currency: "GHS",
        billingTerm: "monthly",
        standardAmount: 99,
      },
    });
    const access = await resolveSubscriptionAccess(t.id);
    expect(access.reason).toBe("demo_exempt");
    expect(access.operable).toBe(true);
  });

  it("does not bypass workspace availability", async () => {
    withDemoAllowlist(DEMO_CODE);
    const suspended = await tenantWithCode(DEMO_CODE, "SUSPENDED");
    const access = await resolveSubscriptionAccess(suspended.id);
    expect(access.reason).toBe("tenant_unavailable");
    expect(access.operable).toBe(false);
  });

  it("keeps role and session security in force for the demo tenant", async () => {
    withDemoAllowlist(DEMO_CODE);
    const t = await tenantWithCode(DEMO_CODE);
    const worker = await prisma.user.create({
      data: {
        tenantId: t.id,
        email: `worker-${Math.random().toString(36).slice(2, 6)}@example.com`,
        fullName: "Demo Worker",
        role: "worker",
        status: "active",
        passwordHash: "x",
        momoEnabled: true,
      },
    });
    session.payload = {
      userId: worker.id,
      role: "worker",
      tenantId: t.id,
      module: "admin", // a worker session on the admin surface: role denial must stand
      tokenVersion: worker.tokenVersion,
    };
    // requireTenantAdminWithSubscription still refuses a non-admin role even
    // though the tenant's subscription is exempt.
    const target = await redirectTargetOf(() => requireTenantAdminWithSubscription()).catch(
      (error) => (error.message.startsWith("REDIRECT:") ? error.message : Promise.reject(error))
    );
    expect(target).toMatch(/unauthorized|REDIRECT/);
    void session;
  });

  it("lets the demo tenant through the paid-operations guard", async () => {
    withDemoAllowlist(DEMO_CODE);
    const t = await tenantWithCode(DEMO_CODE);
    await adminFor(t.id);
    // No package, no rows, no redirect: the operational gate opens.
    const ctx = await requireTenantAdminWithSubscription();
    expect(ctx.tenantId).toBe(t.id);
  });

  it("expires the exemption if the workspace closes", async () => {
    withDemoAllowlist(DEMO_CODE);
    const archived = await tenantWithCode(DEMO_CODE, "ARCHIVED");
    const access = await resolveSubscriptionAccess(archived.id);
    expect(access.reason).toBe("tenant_unavailable");
  });
});
