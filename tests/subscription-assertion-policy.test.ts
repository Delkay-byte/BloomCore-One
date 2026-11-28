/**
 * The subscription assertion contract is the only routing input the middleware
 * can verify at the edge, so its policy matrix is tested directly instead of
 * only through a rendered page.
 */
import { describe, it, expect } from "vitest";
import { SignJWT } from "jose";
import { randomUUID } from "crypto";
import {
  assertionRefreshHref,
  requiresSubscriptionState,
  safeRefreshTarget,
  subscriptionAssertionStatus,
} from "@/lib/security/subscription-assertion";
import {
  createTabAssertion,
  TAB_ASSERTION_POLICY,
  verifyTabAssertion,
} from "@/lib/security/tab-assertion";

describe("subscription assertion policy", () => {
  it("gates only business-tenant surfaces", () => {
    expect(requiresSubscriptionState({ module: "admin" })).toBe(true);
    expect(requiresSubscriptionState({ module: "momo" })).toBe(true);
    expect(requiresSubscriptionState({ module: "susu" })).toBe(true);
    expect(requiresSubscriptionState({ module: "customer" })).toBe(false);
    expect(requiresSubscriptionState({ module: "selection" })).toBe(false);
    expect(requiresSubscriptionState({ module: "platform", kind: "platform" })).toBe(false);
  });

  it("treats an old policy version as stale even when it claims an active plan", () => {
    expect(
      subscriptionAssertionStatus({ module: "admin", pol: 1, sub: "ok" })
    ).toEqual({ status: "stale", why: "policy" });
    expect(
      subscriptionAssertionStatus({ module: "admin", sub: "ok" })
    ).toEqual({ status: "stale", why: "policy" });
  });

  it("treats a missing or blank subscription state as stale, never as allowed", () => {
    for (const sub of [undefined, "", "   "]) {
      expect(
        subscriptionAssertionStatus({ module: "admin", pol: TAB_ASSERTION_POLICY, sub })
      ).toEqual({ status: "stale", why: "missing_state" });
    }
  });

  it("maps a current assertion to allowed or blocked with the reason intact", () => {
    expect(
      subscriptionAssertionStatus({ module: "admin", pol: 2, sub: "ok" })
    ).toEqual({ status: "current", blocked: false });
    expect(
      subscriptionAssertionStatus({ module: "susu", pol: 2, sub: "expired" })
    ).toEqual({ status: "current", blocked: true, reason: "expired" });
  });

  it("only ever returns same-origin paths to the refresh bridge", () => {
    expect(safeRefreshTarget("/admin/momo/customers?x=1")).toBe("/admin/momo/customers?x=1");
    expect(safeRefreshTarget("//evil.example/steal")).toBe("/");
    expect(safeRefreshTarget("https://evil.example")).toBe("/");
    expect(safeRefreshTarget("admin/dashboard")).toBe("/");
    expect(safeRefreshTarget(undefined)).toBe("/");
    expect(assertionRefreshHref("/admin/x?y=2")).toBe(
      "/auth/refresh?next=" + encodeURIComponent("/admin/x?y=2")
    );
  });
});

describe("minted assertions", () => {
  it("carries the signed policy version and the server-resolved state", async () => {
    const token = await createTabAssertion({
      sessionId: randomUUID(),
      module: "admin",
      payload: {
        userId: "u1",
        email: "a@example.com",
        role: "admin",
        tenantId: "t1",
      },
      subscription: { ok: false, reason: "past_due" },
    });
    const claims = await verifyTabAssertion(token);
    expect(claims?.pol).toBe(TAB_ASSERTION_POLICY);
    expect(claims?.sub).toBe("past_due");
  });

  it("verification keeps a pre-policy assertion signed but flags it as stale", async () => {
    const now = Math.floor(Date.now() / 1000);
    const legacy = await new SignJWT({ sid: randomUUID(), module: "admin", sub: "ok" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt(now)
      .setExpirationTime("120s")
      .setIssuer("bloomcore-one")
      .setAudience("bloomcore-one:tab-assertion")
      .sign(new TextEncoder().encode(process.env.JWT_SECRET as string));
    const claims = await verifyTabAssertion(legacy);
    expect(claims).not.toBeNull();
    expect(claims?.pol).toBeUndefined();
    expect(
      subscriptionAssertionStatus({
        module: claims?.module,
        kind: claims?.kind,
        sub: claims?.sub,
        pol: claims?.pol,
      })
    ).toEqual({ status: "stale", why: "policy" });
  });
});
