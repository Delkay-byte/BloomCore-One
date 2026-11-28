/**
 * ============================================================================
 * SUBSCRIPTION GATE — MIDDLEWARE BOUNDARY
 * ============================================================================
 *
 * The middleware is where "paid pages must not load before the redirect" is
 * actually enforced, so these tests drive it with real request objects and real
 * signed tab assertions rather than asserting on the classifier alone.
 *
 * The subscription state is resolved server-side when the assertion is minted
 * and carried in the `sub` claim. These tests cover the middleware's half of
 * that contract: given a state, does it route the browser correctly, and does
 * it leave recovery paths open?
 */

import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { middleware } from "../src/middleware";
import { createTabAssertion, TAB_ASSERTION_HEADER } from "@/lib/security/tab-assertion";
import { verifyTabProof } from "@/lib/security/tab-proof";
import { resolveSubscriptionAccess } from "@/lib/billing/access";
import type { JwtPayload } from "@/lib/auth";

// The assertion route's two dependencies are the proof check and the
// server-side subscription classifier; both are stubbed so the route's own
// decision (how long the assertion may live) is what is under test.
vi.mock("@/lib/security/tab-proof", () => ({ verifyTabProof: vi.fn() }));
vi.mock("@/lib/billing/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/access")>()),
  resolveSubscriptionAccess: vi.fn(),
}));

function payload(
  role: "admin" | "worker" | "collector" | "customer" = "admin",
  modules: ("momo" | "susu" | "customer")[] = ["momo", "susu"]
): JwtPayload {
  return {
    userId: `user-${randomUUID()}`,
    email: "gate-test@example.com",
    fullName: "Gate Test",
    role,
    modules,
    tokenVersion: 0,
    amr: "pwd+mfa",
    jti: randomUUID(),
    tenantId: `tenant-${randomUUID()}`,
  };
}

async function assertionFor(options: {
  surface?: "admin" | "momo" | "susu";
  role?: "admin" | "worker" | "collector" | "customer";
  subscription?: { ok: boolean; reason?: string };
}) {
  return createTabAssertion({
    sessionId: randomUUID(),
    module: options.surface ?? "admin",
    payload: payload(options.role ?? "admin"),
    subscription: options.subscription,
  });
}

function request(pathname: string, assertion?: string) {
  const req = new NextRequest(`http://localhost:3000${pathname}`, {
    headers: assertion ? { [TAB_ASSERTION_HEADER]: assertion } : {},
  });
  return req;
}

describe("subscription gate", () => {
  it("lets an active business through to a paid page", async () => {
    const assertion = await assertionFor({ subscription: { ok: true, reason: "active" } });
    const res = await middleware(request("/admin/momo/customers", assertion));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("lets a demonstration tenant through to a paid page", async () => {
    const assertion = await assertionFor({ subscription: { ok: true, reason: "demo_exempt" } });
    const res = await middleware(request("/admin/susu/accounts", assertion));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("redirects an unpaid administrator to Billing & Plan before the page renders", async () => {
    const assertion = await assertionFor({
      subscription: { ok: false, reason: "pending_payment" },
    });
    const res = await middleware(request("/admin/momo/customers", assertion));

    // A redirect, not a rendered page: the browser never receives the shell.
    expect(res.status).toBe(307);
    const location = res.headers.get("location")!;
    expect(location).toContain("/admin/billing");
    expect(location).toContain("payment=required");
    expect(location).toContain("state=pending_payment");
  });

  it("carries the specific blocked reason so Billing can explain it", async () => {
    for (const reason of ["expired", "suspended", "cancelled", "past_due"]) {
      const assertion = await assertionFor({ subscription: { ok: false, reason } });
      const res = await middleware(request("/admin/susu/accounts", assertion));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain(`state=${reason}`);
    }
  });

  it("sends a worker to the payment-required notice, never to the admin billing page", async () => {
    const assertion = await assertionFor({
      surface: "momo",
      role: "worker",
      subscription: { ok: false, reason: "expired" },
    });
    const res = await middleware(request("/worker/momo/collections", assertion));

    expect(res.status).toBe(307);
    const location = res.headers.get("location")!;
    expect(location).toContain("/unauthorized");
    expect(location).toContain("reason=payment_required");
    // A worker cannot reach the administrator's billing surface.
    expect(location).not.toContain("/admin/billing");
  });

  it("keeps Billing & Plan reachable so an unpaid business can pay", async () => {
    const assertion = await assertionFor({
      subscription: { ok: false, reason: "pending_payment" },
    });
    const res = await middleware(request("/admin/billing", assertion));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("keeps first-login, recovery and workspace selection reachable", async () => {
    const assertion = await assertionFor({
      subscription: { ok: false, reason: "pending_payment" },
    });
    for (const pathname of [
      "/admin/first-login",
      "/admin/recovery",
      "/select-workspace",
      "/worker/first-login",
      "/collector/first-login",
    ]) {
      const res = await middleware(request(pathname, assertion));
      // These must not be bounced to Billing: they are how an owner regains
      // access to the account in the first place.
      expect(res.headers.get("location") ?? "").not.toContain("payment=required");
    }
  });

  it("does not gate an assertion minted before the claim existed", async () => {
    // No subscription state at all: legacy assertions must keep working, or a
    // deployment would lock every existing session out of the product.
    const assertion = await assertionFor({});
    const res = await middleware(request("/admin/momo/customers", assertion));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("expires a blocked assertion quickly so a confirmed payment is not trapped", async () => {
    const blocked = await createTabAssertion({
      sessionId: randomUUID(),
      module: "admin",
      payload: payload(),
      subscription: { ok: false, reason: "pending_payment" },
      ttlSeconds: 15,
    });
    const active = await assertionFor({ subscription: { ok: true, reason: "active" } });

    const decode = (token: string) =>
      JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as {
        iat: number;
        exp: number;
      };

    const blockedClaims = decode(blocked);
    const activeClaims = decode(active);
    expect(blockedClaims.exp - blockedClaims.iat).toBeLessThanOrEqual(15);
    expect(activeClaims.exp - activeClaims.iat).toBe(120);
  });
});

describe("subscription state resolution at the assertion route", () => {
  // The route is the only place that decides how long a blocked assertion may
  // live, and it resolves the state from the database rather than the browser.
  it("mints a 15-second assertion for a blocked tenant and 120 otherwise", async () => {
    const { POST } = await import("@/app/api/auth/tab/assertion/route");

    for (const [operable, expectedTtl] of [
      [false, 15],
      [true, 120],
    ] as const) {
      vi.mocked(verifyTabProof).mockResolvedValue({
        payload: payload(),
        credentialId: "cred-1",
        sessionId: randomUUID(),
        module: "admin",
      } as never);
      vi.mocked(resolveSubscriptionAccess).mockResolvedValue({
        operable,
        reason: operable ? "active" : "pending_payment",
      } as never);

      const res = await POST();
      expect(res.status).toBe(200);
      const body = (await res.json()) as { assertionExpiresIn: number };
      expect(body.assertionExpiresIn).toBe(expectedTtl);
    }
  });

  it("refuses to mint an assertion without a valid proof", async () => {
    const { POST } = await import("@/app/api/auth/tab/assertion/route");
    vi.mocked(verifyTabProof).mockResolvedValue(null);
    const res = await POST();
    expect(res.status).toBe(401);
  });
});
