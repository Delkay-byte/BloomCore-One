/**
 * Role-appropriate agreement notices and Privacy Review access.
 * All identities, tenants and documents are synthetic.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, cleanDatabase } from "./setup";

const { adminHolder, momoHolder, susuHolder, customerHolder, noticeHolder } = vi.hoisted(() => ({
  adminHolder: { current: null as null | Record<string, unknown> },
  momoHolder: { current: null as null | Record<string, unknown> },
  susuHolder: { current: null as null | Record<string, unknown> },
  customerHolder: { current: null as null | Record<string, unknown> },
  noticeHolder: { current: null as null | Record<string, unknown> },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "127.0.0.1" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getAdminSession: async () => adminHolder.current,
    getMomoSession: async () => momoHolder.current,
    getSusuSession: async () => susuHolder.current,
    getCustomerSession: async () => customerHolder.current,
  };
});
vi.mock("@/lib/tenant", () => ({
  requireTenantCustomer: async () => customerHolder.current,
}));
vi.mock("@/lib/actions/onboarding-notice.actions", () => ({
  getMyOnboardingNotice: async () => noticeHolder.current,
}));

import {
  acceptCustomerPrivacyNotice,
  getMyAgreementNotices,
} from "@/lib/actions/agreement-notice.actions";
import { hasActivePrivacyAccess } from "@/lib/risk-intelligence/privacy-access";
import { CUSTOMER_PRIVACY_NOTICE } from "@/lib/legal/customer-privacy-notice";
import { AGREEMENT_CATALOGUE } from "@/lib/risk-intelligence/agreements";
import PrivacyReviewPage from "@/app/admin/(workspace)/privacy-review/page";

async function tenant(name: string) {
  return prisma.businessTenant.create({
    data: {
      code: `BT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      name,
      status: "ACTIVE",
      onboardingStatus: "COMPLETED",
    },
  });
}

async function user(tenantId: string, role: "admin" | "worker" = "admin") {
  return prisma.user.create({
    data: {
      tenantId,
      email: `user-${Math.random().toString(16).slice(2)}@example.test`,
      fullName: "Synthetic User",
      role,
      status: "active",
      passwordHash: "unused",
    },
  });
}

async function customer(tenantId: string, suffix: string) {
  return prisma.customer.create({
    data: {
      tenantId,
      customerId: `CUST-${suffix}`,
      fullName: `Synthetic Customer ${suffix}`,
      phone: `+23320000${suffix}`,
      status: "active",
      portalEnabled: true,
    },
  });
}

async function agreement(tenantId: string, type: string, state: string, version: string) {
  return prisma.participationAgreement.create({
    data: {
      tenantId,
      type,
      title: type,
      version,
      effectiveDate: new Date(),
      documentText: "Synthetic agreement text for unit tests.",
      documentSha256: "a".repeat(64),
      documentRef: "unit-test",
      state,
      signatoryId: "synthetic-signatory",
      signatoryName: "Synthetic Signatory",
      signatoryRole: "owner",
      signatoryAuthority: "business owner",
      authenticationMethod: "unit-test",
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  adminHolder.current = null;
  momoHolder.current = null;
  susuHolder.current = null;
  customerHolder.current = null;
  noticeHolder.current = null;
});

describe("role-appropriate agreement notices", () => {
  it("shows an owner the outstanding required business agreements", async () => {
    const t = await tenant("Agreement Owner");
    const a = await user(t.id);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };

    const outstanding = await getMyAgreementNotices();
    expect(outstanding).toHaveLength(1);
    expect(outstanding[0]).toMatchObject({
      scope: "business_agreements",
      status: "action_required",
      href: "/admin/agreements",
    });

    const catalogueVersion = AGREEMENT_CATALOGUE[0].version;
    await agreement(t.id, "joint_controller", "active", catalogueVersion);
    await agreement(t.id, "participation_terms", "awaiting_countersignature", catalogueVersion);
    const pending = await getMyAgreementNotices();
    expect(pending[0].status).toBe("pending");
    expect(pending[0].version).toBe(`${catalogueVersion} / ${catalogueVersion}`);

    await prisma.participationAgreement.updateMany({
      where: { tenantId: t.id },
      data: { state: "active" },
    });
    const current = await getMyAgreementNotices();
    expect(current[0].status).toBe("current");
    expect(current[0].detail).toContain("executed");
  });

  it("does not show company-wide agreement notices to a branch manager", async () => {
    const t = await tenant("Branch Manager");
    const a = await user(t.id);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };
    await prisma.branchMembership.create({
      data: {
        tenantId: t.id,
        userId: a.id,
        locationId: "synthetic-branch",
        role: "branch_manager",
        status: "active",
      },
    });

    expect(await getMyAgreementNotices()).toEqual([]);
  });

  it("treats a superseded agreement as requiring action again", async () => {
    const t = await tenant("Superseded Owner");
    const a = await user(t.id);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };
    await agreement(t.id, "joint_controller", "active", "v1");
    await agreement(t.id, "participation_terms", "superseded", "v1");
    const notices = await getMyAgreementNotices();
    expect(notices[0].status).toBe("action_required");
  });

  it("requires reacceptance when an active agreement is an older version", async () => {
    const t = await tenant("Reissued Agreement");
    const a = await user(t.id);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };
    const current = AGREEMENT_CATALOGUE[0].version;
    await agreement(t.id, "joint_controller", "active", current);
    await agreement(t.id, "participation_terms", "active", "2020.1-old");
    const notices = await getMyAgreementNotices();
    expect(notices[0].status).toBe("action_required");
    expect(notices[0].version).toContain(current);
    expect(notices[0].detail).toContain("1 of 2");
  });

  it("gives workers and collectors the employee notice, never a business agreement", async () => {
    const t = await tenant("Agent Tenant");
    const w = await user(t.id, "worker");
    momoHolder.current = { userId: w.id, tenantId: t.id, role: "worker" };
    noticeHolder.current = {
      success: true,
      data: {
        version: "notice-2026.1",
        title: "Employee Privacy Notice",
        acknowledged: false,
        acknowledgedAt: null,
        provisional: false,
      },
    };
    const workerNotices = await getMyAgreementNotices();
    expect(workerNotices).toHaveLength(1);
    expect(workerNotices[0]).toMatchObject({
      scope: "employee_notice",
      status: "action_required",
      href: "/worker/privacy-notice",
    });

    momoHolder.current = null;
    susuHolder.current = { userId: w.id, tenantId: t.id, role: "collector" };
    const collectorNotices = await getMyAgreementNotices();
    expect(collectorNotices[0].href).toBe("/collector/privacy-notice");
  });

  it("returns no notices for an unauthenticated or unknown session", async () => {
    expect(await getMyAgreementNotices()).toEqual([]);
    adminHolder.current = { userId: "missing", tenantId: null, role: "admin" };
    expect(await getMyAgreementNotices()).toEqual([]);
  });
});

describe("customer privacy notice acknowledgement", () => {
  it("records explicit receipt for one customer and one version", async () => {
    const t = await tenant("Customer Notices");
    await user(t.id);
    const c = await customer(t.id, "001");
    customerHolder.current = { userId: c.id, tenantId: t.id, role: "customer" };

    const before = await getMyAgreementNotices();
    expect(before[0].status).toBe("action_required");

    const wrong = await acceptCustomerPrivacyNotice({
      version: "not-current",
      confirmed: true,
    });
    expect(wrong.success).toBe(false);

    const unconfirmed = await acceptCustomerPrivacyNotice({
      version: CUSTOMER_PRIVACY_NOTICE.version,
      confirmed: false,
    });
    expect(unconfirmed.success).toBe(false);

    const accepted = await acceptCustomerPrivacyNotice({
      version: CUSTOMER_PRIVACY_NOTICE.version,
      confirmed: true,
    });
    expect(accepted.success).toBe(true);

    const row = await prisma.customerPrivacyNoticeAcceptance.findFirstOrThrow({
      where: { customerId: c.id },
    });
    expect(row.tenantId).toBe(t.id);
    expect(row.noticeVersion).toBe(CUSTOMER_PRIVACY_NOTICE.version);
    expect(row.documentPath).toBe("/privacy");
    expect(row.documentSha256).toBe(CUSTOMER_PRIVACY_NOTICE.sha256);
    expect(row.ipHash).not.toBe("127.0.0.1");
    expect(row.ipHash).toHaveLength(64);

    const after = await getMyAgreementNotices();
    expect(after[0].status).toBe("current");

    const audit = await prisma.auditLog.findFirst({
      where: { action: "customer.privacy_notice_acknowledged", entityId: `${c.id}:${CUSTOMER_PRIVACY_NOTICE.version}` },
    });
    expect(audit).not.toBeNull();
    expect(audit?.tenantId).toBe(t.id);
  });

  it("does not leak one customer's acknowledgement to another customer", async () => {
    const t = await tenant("Customer Isolation");
    const first = await customer(t.id, "101");
    const second = await customer(t.id, "102");
    customerHolder.current = { userId: first.id, tenantId: t.id, role: "customer" };
    await acceptCustomerPrivacyNotice({
      version: CUSTOMER_PRIVACY_NOTICE.version,
      confirmed: true,
    });

    customerHolder.current = { userId: second.id, tenantId: t.id, role: "customer" };
    const secondNotices = await getMyAgreementNotices();
    expect(secondNotices[0].status).toBe("action_required");
    const firstAcceptance = await prisma.customerPrivacyNoticeAcceptance.count({
      where: { customerId: first.id },
    });
    expect(firstAcceptance).toBe(1);
  });

  it("refuses acceptance from any non-customer session", async () => {
    const t = await tenant("Wrong Role");
    adminHolder.current = { userId: "admin-id", tenantId: t.id, role: "admin" };
    const result = await acceptCustomerPrivacyNotice({
      version: CUSTOMER_PRIVACY_NOTICE.version,
      confirmed: true,
    });
    expect(result.success).toBe(false);
    expect(await prisma.customerPrivacyNoticeAcceptance.count()).toBe(0);
  });
});

describe("Privacy Review access", () => {
  it("denies an ordinary owner and redirects a direct URL home", async () => {
    const t = await tenant("Ordinary Owner");
    const a = await user(t.id);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };

    expect(await hasActivePrivacyAccess(a.id)).toBe(false);
    await expect(PrivacyReviewPage()).rejects.toThrow("REDIRECT:/admin/dashboard");
  });

  it("allows an active reviewer grant and closes a revoked grant", async () => {
    const t = await tenant("Privacy Reviewer");
    const a = await user(t.id);
    const grant = await prisma.riskPrivacyAccess.create({
      data: {
        userId: a.id,
        role: "privacy_reviewer",
        grantedById: "platform-test-admin",
        reason: "Synthetic reviewer grant",
        active: true,
      },
    });
    expect(await hasActivePrivacyAccess(a.id)).toBe(true);

    await prisma.riskPrivacyAccess.update({
      where: { id: grant.id },
      data: { active: false, revokedAt: new Date() },
    });
    expect(await hasActivePrivacyAccess(a.id)).toBe(false);
    adminHolder.current = { userId: a.id, tenantId: t.id, role: "admin" };
    await expect(PrivacyReviewPage()).rejects.toThrow("REDIRECT:/admin/dashboard");
  });
});
