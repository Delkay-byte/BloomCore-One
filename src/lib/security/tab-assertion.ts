import { SignJWT, jwtVerify } from "jose";
import type { JwtPayload } from "@/lib/auth";
import type { TabSurface } from "./tab-proof";

/**
 * Edge-safe tab assertion.
 *
 * This is a 120-second, route-gating assertion only. It is never accepted as a
 * data credential: every protected server operation also verifies the
 * proof-of-possession header. The assertion is held in service-worker memory,
 * not persisted in browser storage.
 *
 * The assertion also carries the server-resolved subscription state (`sub`),
 * computed with database access when the assertion is minted, so the
 * middleware can route an unpaid administrator to Billing & Plan before any
 * protected page or data is served. Blocked tenants receive a shorter
 * assertion lifetime so a confirmed payment takes effect on the next
 * navigation.
 */
export const TAB_ASSERTION_HEADER = "x-bloomcore-tab-assertion";
export const TAB_ASSERTION_AUDIENCE = "bloomcore-one:tab-assertion";
export const TAB_ASSERTION_SECONDS = 120;
/**
 * Lifetime for an assertion that carries a blocked subscription state.
 *
 * A confirmed payment must take effect on the next navigation, so the state is
 * re-resolved quickly instead of being trusted for the full two minutes. Both
 * mint sites (tab enrolment and the assertion route) use this one constant so
 * they cannot drift apart.
 */
export const TAB_ASSERTION_BLOCKED_SECONDS = 15;
/**
 * Signed assertion-policy version.
 *
 * Bumped whenever the routing contract tightens, so an assertion minted
 * under an older contract cannot keep granting access after a deployment.
 * The middleware refuses a stale policy version and the service worker
 * silently mints a replacement; the session itself is never revoked.
 *
 * v2 (this release): every business-tenant assertion must carry a
 * server-resolved subscription state (sub). Pre-v2 assertions may omit it.
 */
export const TAB_ASSERTION_POLICY = 2;

function secret(): Uint8Array {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error("JWT_SECRET environment variable is required.");
  return new TextEncoder().encode(value);
}

export interface TabAssertionClaims {
  sid: string;
  module: TabSurface;
  role?: string;
  kind?: string;
  adminId?: string;
  amr?: string;
  forcePasswordReset?: boolean;
  /** "ok" or a blocked reason; absent on assertions minted before this existed. */
  sub?: string;
  /** Signed assertion-policy version. Absent on pre-v2 assertions. */
  pol?: number;
}

export async function createTabAssertion(input: {
  sessionId: string;
  module: TabSurface;
  payload: JwtPayload;
  /** Server-resolved subscription state, computed with database access. */
  subscription?: { ok: boolean; reason?: string };
  /** Lifetime override: blocked tenants use a short TTL (see module docs). */
  ttlSeconds?: number;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const ttl = Math.max(10, Math.min(input.ttlSeconds ?? TAB_ASSERTION_SECONDS, TAB_ASSERTION_SECONDS));
  return new SignJWT({
    sid: input.sessionId,
    module: input.module,
    role: input.payload.role,
    kind: input.payload.kind,
    adminId: input.payload.adminId,
    amr: input.payload.amr,
    forcePasswordReset: input.payload.forcePasswordReset,
    sub: input.subscription
      ? input.subscription.ok
        ? "ok"
        : input.subscription.reason || "pending_payment"
      : undefined,
    pol: TAB_ASSERTION_POLICY,
    iat: now,
    exp: now + ttl,
  } as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(now)
    .setExpirationTime(`${ttl}s`)
    .setIssuer("bloomcore-one")
    .setAudience(TAB_ASSERTION_AUDIENCE)
    .sign(secret());
}

export async function verifyTabAssertion(
  token: string | null | undefined
): Promise<TabAssertionClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), {
      issuer: "bloomcore-one",
      audience: TAB_ASSERTION_AUDIENCE,
    });
    const claims = payload as Record<string, unknown>;
    if (typeof claims.sid !== "string" || typeof claims.module !== "string") {
      return null;
    }
    return {
      sid: claims.sid,
      module: claims.module as TabSurface,
      role: typeof claims.role === "string" ? claims.role : undefined,
      kind: typeof claims.kind === "string" ? claims.kind : undefined,
      adminId: typeof claims.adminId === "string" ? claims.adminId : undefined,
      amr: typeof claims.amr === "string" ? claims.amr : undefined,
      forcePasswordReset: Boolean(claims.forcePasswordReset),
      sub: typeof claims.sub === "string" ? claims.sub : undefined,
      pol: typeof claims.pol === "number" ? claims.pol : undefined,
    };
  } catch {
    return null;
  }
}
