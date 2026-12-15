/**
 * ============================================================================
 * TAB ENROLMENT — ASSERTION CONTRACT
 * ============================================================================
 *
 * `/api/auth/tab/enroll` mints the assertion the browser carries on its FIRST
 * navigation after sign-in (including after MFA). The middleware evaluates that
 * assertion before any workspace renders, so it has to satisfy the same policy
 * as a later re-mint: a business-tenant surface must carry the server-resolved
 * subscription state.
 *
 * When it did not, every login was classified as `stale` and redirected to the
 * assertion-refresh bridge, which depends on the service worker having already
 * claimed the new document. On staging that hand-off did not complete, so a
 * valid post-MFA session was stranded on the refresh screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type { JwtPayload } from "@/lib/auth";
import {
  TAB_ASSERTION_BLOCKED_SECONDS,
  TAB_ASSERTION_POLICY,
  TAB_ASSERTION_SECONDS,
  verifyTabAssertion,
} from "@/lib/security/tab-assertion";
import { subscriptionAssertionStatus } from "@/lib/security/subscription-assertion";

vi.mock("@/lib/db", () => ({
  db: {
    tabCredential: {
      upsert: vi.fn(async () => ({
        id: "cred-enroll-1",
        sessionId: "sess-enroll-1",
      })),
    },
    platformSuperAdmin: {
      findUnique: vi.fn(async () => ({ status: "active", tokenVersion: 1 })),
    },
  },
}));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  verifyToken: vi.fn(),
  isSessionCurrent: vi.fn(async () => true),
}));

vi.mock("@/lib/platform-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform-auth")>()),
  verifyPlatformToken: vi.fn(async () => null),
}));

vi.mock("@/lib/security/session-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/session-store")>()),
  isSessionRecordActive: vi.fn(async () => true),
}));

vi.mock("@/lib/billing/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/access")>()),
  resolveActorSubscriptionAccess: vi.fn(),
}));

const JWK = JSON.stringify({ kty: "EC", crv: "P-256", x: "a", y: "b" });

function tenantPayload(overrides: Partial<JwtPayload> = {}): JwtPayload {
  const now = Math.floor(Date.now() / 1000);
  return {
    userId: "user-qa-agent",
    email: "staging.qa.agent@maacash.test",
    fullName: "QA Agent",
    role: "worker",
    modules: ["momo"],
    module: "momo",
    tenantId: "tenant-qa",
    tokenVersion: 4,
    amr: "pwd+mfa",
    forcePasswordReset: false,
    jti: "11111111-2222-3333-4444-555555555555",
    iat: now,
    exp: now + 8 * 60 * 60,
    ...overrides,
  } as JwtPayload;
}

function enrollRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/auth/tab/enroll", {
    method: "POST",
    headers: {
      authorization: "Bearer test-login-token",
      "content-type": "application/json",
    },
    body: JSON.stringify({ publicKeyJwk: JWK }),
  });
}

async function enroll() {
  const { POST } = await import("@/app/api/auth/tab/enroll/route");
  const response = await POST(enrollRequest());
  const body = (await response.json()) as {
    assertion: string;
    assertionExpiresIn: number;
  };
  const claims = await verifyTabAssertion(body.assertion);
  return { response, body, claims };
}

describe("assertion minted at tab enrolment", () => {
  beforeEach(() => {
    // Staging runs with mandatory MFA; the contract under test is the one the
    // post-MFA enrolment uses.
    vi.stubEnv("MFA_ENFORCEMENT", "enforce");
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("carries the server-resolved subscription state so the first navigation is already current", async () => {
    const { verifyToken } = await import("@/lib/auth");
    const { resolveActorSubscriptionAccess } = await import("@/lib/billing/access");
    const payload = tenantPayload();
    vi.mocked(verifyToken).mockResolvedValue(payload as never);
    vi.mocked(resolveActorSubscriptionAccess).mockResolvedValue({
      operable: true,
      reason: "active",
    } as never);

    const { response, body, claims } = await enroll();

    expect(response.status).toBe(200);
    expect(vi.mocked(resolveActorSubscriptionAccess)).toHaveBeenCalledWith(
      payload.tenantId,
      payload.userId
    );
    expect(claims?.sub).toBe("ok");
    expect(claims?.pol).toBe(TAB_ASSERTION_POLICY);
    // The regression: this used to be "stale/missing_state", which sent every
    // freshly authenticated browser to /auth/refresh.
    expect(subscriptionAssertionStatus(claims ?? {})).toEqual({
      status: "current",
      blocked: false,
    });
    expect(body.assertionExpiresIn).toBe(TAB_ASSERTION_SECONDS);
  });

  it("carries a blocked reason and a short lifetime for a tenant that cannot operate", async () => {
    const { verifyToken } = await import("@/lib/auth");
    const { resolveActorSubscriptionAccess } = await import("@/lib/billing/access");
    vi.mocked(verifyToken).mockResolvedValue(tenantPayload() as never);
    vi.mocked(resolveActorSubscriptionAccess).mockResolvedValue({
      operable: false,
      reason: "pending_payment",
    } as never);

    const { body, claims } = await enroll();

    expect(claims?.sub).toBe("pending_payment");
    expect(subscriptionAssertionStatus(claims ?? {})).toEqual({
      status: "current",
      blocked: true,
      reason: "pending_payment",
    });
    // A confirmed payment must be visible on the next navigation.
    expect(body.assertionExpiresIn).toBe(TAB_ASSERTION_BLOCKED_SECONDS);
  });

  it("does not consult tenant billing for a platform console session", async () => {
    const { verifyToken } = await import("@/lib/auth");
    const { resolveActorSubscriptionAccess } = await import("@/lib/billing/access");
    const now = Math.floor(Date.now() / 1000);
    vi.mocked(verifyToken).mockResolvedValue(null as never);
    const { verifyPlatformToken } = await import("@/lib/platform-auth");
    vi.mocked(verifyPlatformToken).mockResolvedValue({
      adminId: "platform-admin-1",
      email: "ops@bloomcore.test",
      fullName: "Operator",
      kind: "platform",
      tokenVersion: 1,
      jti: "99999999-2222-3333-4444-555555555555",
      iat: now,
      exp: now + 3600,
      amr: "pwd+mfa",
    } as never);

    const { response, claims } = await enroll();

    expect(response.status).toBe(200);
    expect(vi.mocked(resolveActorSubscriptionAccess)).not.toHaveBeenCalled();
    expect(claims?.kind).toBe("platform");
    expect(subscriptionAssertionStatus(claims ?? {})).toEqual({
      status: "not_applicable",
    });
  });

  it("still refuses to enrol a tab for a password-only session", async () => {
    const { verifyToken } = await import("@/lib/auth");
    vi.mocked(verifyToken).mockResolvedValue(
      tenantPayload({ amr: "pwd" } as Partial<JwtPayload>) as never
    );
    // MFA_ENFORCEMENT is "enforce" in this unit suite (see vitest setup).
    const { POST } = await import("@/app/api/auth/tab/enroll/route");
    const response = await POST(enrollRequest());
    expect(response.status).toBe(401);
  });
});
