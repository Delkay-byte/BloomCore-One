import { SignJWT, jwtVerify } from "jose";
import { cache } from "react";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { db } from "./db";
import { redirect } from "next/navigation";
import { mfaPolicy } from "./security/config";
import {
  createSessionRecord,
  isSessionRecordActive,
  revokeAllSubjectSessions,
  revokeSession,
  touchSessionRecord,
} from "./security/session-store";
import { allowLegacyCookieSessions } from "./security/tab-session";
import { verifyTabProof } from "./security/tab-proof";

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error(
      "JWT_SECRET environment variable is required. " +
      "Set it in your .env file. See .env.example for details."
    );
  }
  return new TextEncoder().encode(secret);
}

// ---------------------------------------------------------------------------
// Session security policy (server-enforced)
// ---------------------------------------------------------------------------
/** Safely parse a positive integer from env, falling back to default. */
function safeInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const SESSION_POLICY = {
  /** 8 hours — inactivity timeout (generous pilot/testing value) */
  INACTIVITY_TIMEOUT_SECONDS: safeInt(
    process.env.SESSION_IDLE_TIMEOUT_SECONDS,
    28800
  ),
  /** 2 hours — background/hidden-page grace (generous pilot/testing value) */
  BACKGROUND_TIMEOUT_SECONDS: safeInt(
    process.env.SESSION_BACKGROUND_TIMEOUT_SECONDS,
    7200
  ),
  /** 8 hours — absolute session lifetime (generous pilot/testing value) */
  ABSOLUTE_TIMEOUT_SECONDS: safeInt(
    process.env.SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    28800
  ),
  /** Warning shown 60 seconds before inactivity expiry */
  WARNING_BEFORE_SECONDS: 60,
} as const;

/**
 * MODULE-SCOPED, TAB-SCOPED SESSION ARCHITECTURE
 *
 * A session token is a signed JWT whose `jti` also exists in the server-side
 * SessionRecord registry. The token is transported in the
 * `x-bloomcore-tab-session` request header, which the same-origin service
 * worker injects from a per-tab mapping. No authentication cookie is issued
 * or trusted in production.
 *
 * Why the header: cookies are shared by every tab in a browser profile, so a
 * cookie can never identify a tab. The service worker can. A new tab has no
 * mapping, so copying an authenticated URL does not transfer authentication.
 *
 * The module name still scopes which surface the token may open
 * (`/admin`, `/worker`, `/collector`, `/customer`, `/platform`). A token
 * issued for one module cannot authenticate another.
 *
 * The cookie names below are retained only to delete pre-migration cookies and
 * to support the explicitly test-only compatibility bridge. Production
 * requests with a cookie and no header are treated as unauthenticated.
 */

export type ModuleName = "admin" | "momo" | "susu" | "customer";

const LEGACY_COOKIE_NAME = "bik-prestige-token";
export const SESSION_COOKIES: Record<ModuleName, string> = {
  admin: "bik-admin-session",
  momo: "bik-worker-session",
  susu: "bik-collector-session",
  customer: "bik-customer-session",
};
export const SELECTION_COOKIE_NAME = "bik-workspace-select";

export interface JwtPayload {
  userId: string;
  email: string;
  fullName?: string;
  role: "admin" | "worker" | "collector" | "customer"; // primary role (kept for compatibility)
  modules?: ("momo" | "susu" | "customer")[];          // authorized business modules
  /** Module this token was issued for. Binds a dual-role session to one workspace. */
  module?: ModuleName;
  locationId?: string;
  collectorId?: string;
  tenantId?: string | null;
  forcePasswordReset?: boolean;
  tokenVersion?: number;
  /** Server-side session registry id. */
  jti?: string;
  /** Distinguishes session tokens from workspace-selection tokens. */
  tokenUse?: "session" | "workspace-selection";
  /** Platform token marker. */
  kind?: "platform" | "workspace-selection";
  /** PlatformSuperAdmin.id for platform tokens. */
  adminId?: string;
  /** Authentication methods used for this session. */
  amr?: "pwd" | "pwd+mfa";
  /** Epoch seconds — when this token was issued (server-authoritative) */
  iat?: number;
  /** Epoch seconds — absolute expiry timestamp */
  exp?: number;
  /** Epoch seconds — last recorded meaningful activity */
  lastActivityAt?: number;
}

/** Short-lived token issued after login when the user must pick a workspace. */
export interface SelectionPayload {
  userId: string;
  email: string;
  fullName: string;
  modules: ("momo" | "susu")[];
  /** Authentication context established by the completed login. */
  amr?: "pwd" | "pwd+mfa";
  jti?: string;
  tokenUse?: "workspace-selection";
}

const JWT_ISSUER = "bloomcore-one";
const SESSION_AUDIENCE = "bloomcore-one:session";
const SELECTION_AUDIENCE = "bloomcore-one:workspace-selection";

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createToken(payload: JwtPayload): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const absoluteExpiry = now + SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS;
  // jose setExpirationTime: strings like "15m" are durations-from-now;
  // numbers are ALSO durations-from-now (not absolute timestamps).
  // Convert seconds to a jose-compatible string to avoid misinterpretation.
  const expirySeconds = SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS;
  const expiryMinutes = Math.floor(expirySeconds / 60);
  const expiryString = expiryMinutes >= 60
    ? `${Math.floor(expiryMinutes / 60)}h${expiryMinutes % 60 > 0 ? `${expiryMinutes % 60}m` : ""}`
    : `${expiryMinutes}m`;
  return new SignJWT({
    ...payload,
    iat: now,
    exp: absoluteExpiry,
    lastActivityAt: now,
    jti: payload.jti ?? randomUUID(),
    tokenUse: "session",
  } as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(now)
    .setExpirationTime(expiryString)
    .setIssuer(JWT_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .sign(getJwtSecret());
}

export async function createSelectionToken(payload: SelectionPayload): Promise<string> {
  return new SignJWT({
    ...payload,
    kind: "workspace-selection",
    jti: payload.jti ?? randomUUID(),
    tokenUse: "workspace-selection",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("15m")
    .setIssuer(JWT_ISSUER)
    .setAudience(SELECTION_AUDIENCE)
    .sign(getJwtSecret());
}

/**
 * Verify a token. New tokens carry issuer/audience/use claims and are checked
 * strictly. Pre-hardening tokens (no issuer) remain valid until their existing
 * short expiry so a deploy does not sign every user out.
 */
export async function verifyToken<T = JwtPayload>(token: string): Promise<T | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    const claims = payload as Record<string, unknown>;
    if (claims.iss !== undefined && claims.iss !== JWT_ISSUER) return null;
    if (claims.aud !== undefined) {
      const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const expected = [
        SESSION_AUDIENCE,
        SELECTION_AUDIENCE,
        "bloomcore-one:platform",
      ];
      if (!audience.some((value) => expected.includes(value))) return null;
    }
    if (
      claims.tokenUse !== undefined &&
      claims.tokenUse !== "session" &&
      claims.tokenUse !== "workspace-selection"
    ) {
      return null;
    }
    return payload as unknown as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Server-side session validation
// ---------------------------------------------------------------------------

export type SessionStatus =
  | "valid"
  | "inactivity_expired"
  | "absolute_expired"
  | "background_expired"
  | "invalid";

/**
 * Check whether a JWT payload is still valid against the server-side
 * session policy.  All timers are enforced here — the client cannot
 * manipulate them.
 */
export function validateSessionTiming(payload: JwtPayload): SessionStatus {
  const now = Math.floor(Date.now() / 1000);

  // 1. Absolute lifetime
  if (payload.exp && now > payload.exp) {
    return "absolute_expired";
  }

  // 2. Inactivity timeout
  const lastActivity = payload.lastActivityAt ?? payload.iat ?? 0;
  if (now - lastActivity > SESSION_POLICY.INACTIVITY_TIMEOUT_SECONDS) {
    return "inactivity_expired";
  }

  return "valid";
}

/**
 * Create a refreshed token with the current timestamp as lastActivityAt.
 * The absolute expiry (exp) is NOT extended — only inactivity resets.
 */
export async function refreshLastActivity(payload: JwtPayload): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const iat = payload.iat ?? now;
  // Use remaining seconds from the original exp, or fall back to full timeout
  const remainingSeconds = payload.exp ? Math.max(0, payload.exp - now) : SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS;
  const remainingMinutes = Math.max(1, Math.floor(remainingSeconds / 60));
  const expiryString = remainingMinutes >= 60
    ? `${Math.floor(remainingMinutes / 60)}h${remainingMinutes % 60 > 0 ? `${remainingMinutes % 60}m` : ""}`
    : `${remainingMinutes}m`;
  return new SignJWT({
    ...payload,
    lastActivityAt: now,
    exp: payload.exp ?? (now + SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS),
  } as unknown as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(iat)
    .setExpirationTime(expiryString)
    .setIssuer(JWT_ISSUER)
    .setAudience(
      payload.tokenUse === "workspace-selection"
        ? SELECTION_AUDIENCE
        : SESSION_AUDIENCE
    )
    .sign(getJwtSecret());
}

// ---------------------------------------------------------------------------
// Cookie management
// ---------------------------------------------------------------------------

/**
 * Test-only cookie bridge. Production never reaches this branch because
 * `allowLegacyCookieSessions()` requires NODE_ENV=test.
 */
async function readLegacyCookieSession(
  module: ModuleName
): Promise<JwtPayload | null> {
  if (!allowLegacyCookieSessions()) return null;
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIES[module])?.value;
    if (!token) return null;
    const payload = await verifyToken<JwtPayload>(token);
    if (!payload?.userId) return null;
    if (payload.tokenUse === "workspace-selection") return null;
    const normalized = normalizePayload(payload);
    if (mfaPolicy() === "enforce" && normalized.amr !== "pwd+mfa") return null;
    if (!payloadMatchesModule(normalized, module)) return null;
    if (validateSessionTiming(normalized) !== "valid") return null;
    if (!(await isSessionRecordActive(normalized.jti))) return null;
    return normalized;
  } catch {
    return null;
  }
}

/**
 * Create a session and return its token. The caller hands the token to the
 * current tab's service worker; it is never written to a browser cookie.
 */
export async function createModuleSession(
  module: ModuleName,
  payload: JwtPayload
): Promise<string> {
  const jti = payload.jti ?? randomUUID();
  const token = await createToken({ ...payload, jti });
  await createSessionRecord({
    id: jti,
    subjectType: payload.role === "customer" ? "customer" : "user",
    subjectId: payload.userId,
    tenantId: payload.tenantId ?? null,
    expiresAt: new Date(
      Date.now() + SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS * 1000
    ),
  });
  // Test migration bridge only. Production never writes an auth cookie.
  if (allowLegacyCookieSessions()) {
    try {
      const cookieStore = await cookies();
      cookieStore.set(SESSION_COOKIES[module], token, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS + 60,
      });
    } catch {
      // no request cookie store in a unit-test context
    }
  }
  return token;
}

/**
 * Backwards-compatible name used by existing call sites. Returns the token so
 * a server action can hand it to the calling tab. It no longer sets a cookie.
 */
export async function setModuleSession(
  module: ModuleName,
  payload: JwtPayload
): Promise<string> {
  return createModuleSession(module, payload);
}

/** Revoke one session server-side (used by logout and account changes). */
export async function revokeSessionToken(
  payload: JwtPayload | null,
  reason: string
): Promise<void> {
  if (!payload?.jti) return;
  await revokeSession(payload.jti, reason);
}

/** Revoke every session belonging to an account. */
export async function revokeAllUserSessions(
  subjectType: "user" | "customer" | "platform",
  subjectId: string,
  reason: string
): Promise<void> {
  await revokeAllSubjectSessions(subjectType, subjectId, reason);
}

/**
 * Workspace-selection tokens now travel through the same tab header as a
 * session. Kept as a no-op compatibility shim for callers that used to write
 * the shared selection cookie.
 */
export async function setSelectionSession(token: string) {
  void token;
}

export async function clearModuleSession(module: ModuleName) {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIES[module]);
}

/** Terminate every known session for this browser (full logout). */
export async function clearAllSessions() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIES.admin);
  cookieStore.delete(SESSION_COOKIES.momo);
  cookieStore.delete(SESSION_COOKIES.susu);
  cookieStore.delete(SESSION_COOKIES.customer);
  cookieStore.delete(SELECTION_COOKIE_NAME);
  // Legacy single-cookie sessions (pre hardening)
  cookieStore.delete(LEGACY_COOKIE_NAME);
}

// ---------------------------------------------------------------------------
// Session readers (per module)
// ---------------------------------------------------------------------------

function normalizePayload(payload: JwtPayload): JwtPayload {
  return {
    ...payload,
    modules: Array.isArray(payload.modules)
      ? payload.modules
      : payload.role === "worker"
        ? ["momo"]
        : payload.role === "collector"
          ? ["susu"]
          : [],
    tokenVersion: typeof payload.tokenVersion === "number" ? payload.tokenVersion : 0,
    iat: typeof payload.iat === "number" ? payload.iat : Math.floor(Date.now() / 1000),
    exp: typeof payload.exp === "number"
      ? payload.exp
      : Math.floor(Date.now() / 1000) + SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS,
    lastActivityAt: typeof payload.lastActivityAt === "number"
      ? payload.lastActivityAt
      : (typeof payload.iat === "number" ? payload.iat : Math.floor(Date.now() / 1000)),
  };
}

/**
 * Resolve a session for a module from the tab transport header.
 *
 * Every call validates: JWT signature/audience, module capability, MFA policy,
 * server-side timing, and the SessionRecord registry (revocation/logout). A
 * browser-supplied role, tenant or user id is never accepted as proof.
 */
export const readModuleCookie = cache(async function readModuleCookie(module: ModuleName): Promise<JwtPayload | null> {
  const verified = await verifyTabProof(module);
  if (verified) {
    const normalized = normalizePayload(verified.payload);
    if (!payloadMatchesModule(normalized, module)) {
      console.error("[tabdiag]", "module_mismatch", module, normalized.module);
      return null;
    }
    if (!(await isSessionCurrent(normalized))) {
      console.error("[tabdiag]", "session_not_current", module, normalized.userId, normalized.tokenVersion, normalized.amr);
      return null;
    }
    return normalized;
  }
  console.error("[tabdiag]", "proof_null", module);
  return readLegacyCookieSession(module);
});

/** True when this token was issued for the requested module surface. */
function payloadMatchesModule(payload: JwtPayload, module: ModuleName): boolean {
  // New tokens carry the exact issue surface. This is what stops a dual-role
  // token minted for MoMo from being enrolled as a Susu tab credential.
  if (payload.module) return payload.module === module;
  if (module === "admin") return payload.role === "admin";
  if (module === "customer") {
    return payload.role === "customer" && (payload.modules ?? []).includes("customer");
  }
  return (payload.modules ?? []).includes(module);
}

export async function getAdminSession(): Promise<JwtPayload | null> {
  return readModuleCookie("admin");
}

export async function getMomoSession(): Promise<JwtPayload | null> {
  return readModuleCookie("momo");
}

export async function getSusuSession(): Promise<JwtPayload | null> {
  return readModuleCookie("susu");
}

export async function getCustomerSession(): Promise<JwtPayload | null> {
  return readModuleCookie("customer");
}

/** Any authenticated module session (used by shared APIs such as /api/auth/me). */
export async function getAnyAuthUser(): Promise<JwtPayload | null> {
  return (await getAdminSession()) ?? (await getMomoSession()) ?? (await getSusuSession()) ?? (await getCustomerSession());
}

export interface ModuleSession {
  /** The module whose session actually authenticated this request. */
  module: ModuleName;
  user: JwtPayload;
}

/**
 * Resolve whichever module session is attached to this tab, together with the
 * module that produced it.
 *
 * The module is the authorization scope: callers that need a tenant context
 * MUST resolve it with this module, not with `user.role`. A dual-role account
 * keeps one primary role (for example `worker`) while working in the Susu tab,
 * so the role is not a reliable workspace identifier.
 */
export async function getAnyModuleSession(): Promise<ModuleSession | null> {
  const readers: Array<[ModuleName, () => Promise<JwtPayload | null>]> = [
    ["momo", getMomoSession],
    ["susu", getSusuSession],
    ["admin", getAdminSession],
    ["customer", getCustomerSession],
  ];
  for (const [module, read] of readers) {
    const user = await read();
    if (user) return { module, user };
  }
  return null;
}

export async function getSelectionUser(): Promise<SelectionPayload | null> {
  const verified = await verifyTabProof("selection", { allowSelection: true });
  if (verified) {
    const payload = verified.payload as unknown as SelectionPayload & {
      kind?: string;
    };
    if (payload.kind !== "workspace-selection") return null;
    return {
      userId: payload.userId,
      email: payload.email,
      fullName: payload.fullName,
      modules: payload.modules,
      // SEC-08: carry the authentication context through selection. Dropping it
      // would silently downgrade a second-factor sign-in to password-only when
      // the workspace session is issued.
      amr: payload.amr,
    };
  }

  if (!allowLegacyCookieSessions()) return null;
  try {
    const token = (await cookies()).get(SELECTION_COOKIE_NAME)?.value;
    if (!token) return null;
    const payload = await verifyToken<SelectionPayload & { kind?: string }>(token);
    if (!payload || payload.kind !== "workspace-selection") return null;
    return {
      userId: payload.userId,
      email: payload.email,
      fullName: payload.fullName,
      modules: payload.modules,
      amr: payload.amr,
    };
  } catch {
    return null;
  }
}

/** True when the stored session matches the user's current tokenVersion. */
export async function isSessionCurrent(payload: JwtPayload): Promise<boolean> {
  try {
    // Server-side timing enforcement applies to every role.
    const timingStatus = validateSessionTiming(payload);
    if (timingStatus !== "valid") return false;

    // Revoked/logged-out sessions are rejected even if the JWT is still valid.
    if (!(await isSessionRecordActive(payload.jti))) return false;

    // Under enforcement, a password-only session is not enough.
    if (mfaPolicy() === "enforce" && payload.amr !== "pwd+mfa") return false;

    // Customer sessions are validated against the Customer record, not User.
    if (payload.role === "customer") {
      const customer = await db.customer.findUnique({
        where: { id: payload.userId },
        select: {
          status: true,
          tokenVersion: true,
          forcePortalPasswordReset: true,
        },
      });
      if (!customer || customer.status !== "active") return false;
      if ((customer.tokenVersion ?? 0) !== (payload.tokenVersion ?? 0)) return false;
      // A session created before a mandatory portal password upgrade cannot
      // outlive the flag: the upgrade must be completed through the challenge
      // flow, which issues a fresh session only afterwards.
      if (customer.forcePortalPasswordReset) return false;
      return true;
    }

    const user = await db.user.findUnique({
      where: { id: payload.userId },
      select: {
        tokenVersion: true,
        status: true,
        emailVerified: true,
        forcePasswordReset: true,
      },
    });
    if (!user || user.status !== "active") return false;
    if (!user.emailVerified) return false;
    if (user.tokenVersion !== (payload.tokenVersion ?? 0)) return false;
    // Same rule for tenant accounts: no live session survives a mandatory
    // password upgrade, so the challenge cannot be skipped by keeping an older
    // session open.
    if (user.forcePasswordReset) return false;
    return true;
  } catch (error) {
    console.error("[tabdiag]", "session_current_exception", error instanceof Error ? error.message : "unknown");
    return false;
  }
}

/**
 * Refresh a session cookie with updated lastActivityAt.
 * Returns the new token so the caller can set it.
 */
export async function refreshSession(module: ModuleName): Promise<string | null> {
  const verified = await verifyTabProof(module);
  if (!verified) return null;
  const normalized = normalizePayload(verified.payload);
  if (!payloadMatchesModule(normalized, module)) return null;
  if (!(await isSessionCurrent(normalized))) return null;
  await touchSessionRecord(verified.sessionId);
  return verified.sessionId;
}

/**
 * Get the current session status for the active module.
 * Used by client-side session monitor to display warnings.
 */
export async function getCurrentSessionStatus(): Promise<{
  status: SessionStatus;
  secondsUntilInactivity: number;
  secondsUntilAbsolute: number;
} | null> {
  const user = await getAnyAuthUser();
  if (!user) return null;
  const now = Math.floor(Date.now() / 1000);
  const lastActivity = user.lastActivityAt ?? user.iat ?? now;
  const secondsUntilInactivity = Math.max(0, SESSION_POLICY.INACTIVITY_TIMEOUT_SECONDS - (now - lastActivity));
  const secondsUntilAbsolute = Math.max(0, (user.exp ?? now + SESSION_POLICY.ABSOLUTE_TIMEOUT_SECONDS) - now);
  const status = validateSessionTiming(user);
  return { status, secondsUntilInactivity, secondsUntilAbsolute };
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

export async function requireAuth(): Promise<JwtPayload> {
  const user = await getAnyAuthUser();
  if (!user) redirect("/login");
  if (!(await isSessionCurrent(user))) {
    redirect("/login?reason=session_expired");
  }
  return user;
}

export async function requireAdmin(): Promise<JwtPayload> {
  const user = await getAdminSession();
  if (!user) redirect("/login");
  if (!(await isSessionCurrent(user))) {
    redirect("/login?reason=session_expired");
  }
  if (user.role !== "admin") redirect("/unauthorized");
  return user;
}

/** Guard for MoMo worker pages/actions: requires an active momo capability. */
export async function requireWorker(): Promise<JwtPayload> {
  const user = await getMomoSession();
  if (!user) redirect("/login");
  if (!(await isSessionCurrent(user))) {
    redirect("/login?reason=session_expired");
  }
  if (!(user.modules ?? []).includes("momo")) redirect("/unauthorized");
  return user;
}

/** Guard for Susu collector pages/actions: requires an active susu capability. */
export async function requireCollector(): Promise<JwtPayload> {
  const user = await getSusuSession();
  if (!user) redirect("/login");
  if (!(await isSessionCurrent(user))) {
    redirect("/login?reason=session_expired");
  }
  if (!(user.modules ?? []).includes("susu")) redirect("/unauthorized");
  return user;
}

/**
 * Canonical authenticated-collector resolution for Susu server actions.
 *
 * A user is a Susu collector iff they hold a valid Susu module session AND an
 * active Collector record exists for their account. The primary User.role is
 * deliberately NOT used: the platform grants Susu capability to worker-role
 * accounts via susuEnabled (see updateWorker's "Susu (collector)" toggle), so
 * role-based gates would reject legitimate collectors. This is the single
 * server-side source of truth — collectors are never resolved from browser
 * input (no collectorId from the client).
 */
export async function resolveAuthenticatedCollector(): Promise<{
  user: JwtPayload;
  collector: { id: string; status: string };
} | null> {
  const user = await getSusuSession();
  if (!user) return null;
  if (!(user.modules ?? []).includes("susu")) return null;
  const collector = await db.collector.findFirst({
    where: { userId: user.userId, status: "active" },
    select: { id: true, status: true },
  });
  if (!collector) return null;
  return { user, collector };
}

/** Guard for Customer portal pages/actions: requires an active customer capability. */
export async function requireCustomer(): Promise<JwtPayload> {
  const user = await getCustomerSession();
  if (!user) redirect("/login?role=customer");
  if (!(await isSessionCurrent(user))) {
    redirect("/login?role=customer&reason=session_expired");
  }
  if (!(user.modules ?? []).includes("customer")) redirect("/unauthorized");
  return user;
}

// Legacy alias retained for existing call sites.
export const getAuthUser = getAnyAuthUser;

export async function getFullUser(userId: string) {
  return db.user.findUnique({
    where: { id: userId },
    include: { location: true },
  });
}
