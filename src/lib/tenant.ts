import { db } from "./db";
import { headers } from "next/headers";
import { resolveActorSubscriptionAccess, resolveSubscriptionAccess } from "./billing/access";
import { notFound, redirect } from "next/navigation";
import {
  getAdminSession,
  getMomoSession,
  getSusuSession,
  getCustomerSession,
  isSessionCurrent,
  type ModuleName,
} from "./auth";

/**
 * ============================================================================
 * CANONICAL TENANT CONTEXT
 * ============================================================================
 *
 * Every tenant-owned read or write in this application resolves its authorized
 * tenant through this module. There is deliberately no other way to obtain a
 * tenantId.
 *
 * The chain is always:
 *
 *   module session cookie
 *        ↓  (JWT signature + server-side session timing + tokenVersion)
 *   verified JwtPayload
 *        ↓  (User row re-read from the database)
 *   user.tenantId
 *        ↓  (BusinessTenant row re-read from the database)
 *   BusinessTenant with status ACTIVE
 *        ↓  (module entitlement)
 *   TenantContext
 *
 * A browser-supplied `tenantId` is NEVER an input to this function. Client
 * code cannot influence which tenant it resolves to, which is what makes
 * cross-tenant ID substitution structurally impossible rather than merely
 * discouraged.
 *
 * FAIL CLOSED: if any link in the chain is missing — no session, unknown user,
 * user with no tenant, tenant missing, tenant suspended/archived, module not
 * entitled — the resolver returns null. Callers must treat null as "deny".
 * There is no global fallback and no "first tenant" default.
 */

export interface TenantContext {
  /** Authorized tenant id — the ONLY tenant this request may touch. */
  tenantId: string;
  tenantCode: string;
  tenantName: string;
  momoEnabled: boolean;
  susuEnabled: boolean;
  /** Authenticated user id (User.id, or Customer.id for the portal). */
  userId: string;
  role: string;
  /** Business modules this session may use, intersected with tenant entitlement. */
  modules: ("momo" | "susu")[];
}

/** Raised when a tenant cannot be resolved. Never swallowed into a fallback. */
export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantContextError";
  }
}

/**
 * Which business modules does this tenant actually have enabled?
 * Tenant entitlement is the authority — a user's own capability flag is not.
 */
function entitledModules(tenant: {
  momoEnabled: boolean;
  susuEnabled: boolean;
}): ("momo" | "susu")[] {
  const out: ("momo" | "susu")[] = [];
  if (tenant.momoEnabled) out.push("momo");
  if (tenant.susuEnabled) out.push("susu");
  return out;
}

/**
 * Tenant statuses that may open the workspace at all.
 *
 * A newly provisioned business is created in PENDING_PAYMENT, so it must be able
 * to resolve a context for its owner to reach billing. This does NOT grant money
 * operations: paid actions are blocked by enforcePaidOperations() and package
 * limits by checkPackageLimit(), which read the subscription state rather than
 * the tenant status. Suspension still blocks every tenant operation.
 */
const OPERABLE_STATUSES = new Set(["ACTIVE", "PENDING_PAYMENT"]);

/** Customer portal statuses: a suspended business's portal stays closed. */
const CUSTOMER_OPERABLE_STATUSES = new Set(["ACTIVE"]);

/**
 * Resolve the tenant context for a staff module session.
 *
 * @param module  which module cookie to read — this is the authorization scope
 * @param requiredModule  when set, the tenant must have this module enabled
 */
export async function getTenantContext(
  module: ModuleName,
  requiredModule?: "momo" | "susu"
): Promise<TenantContext | null> {
  try {
    const session =
      module === "admin"
        ? await getAdminSession()
        : module === "momo"
          ? await getMomoSession()
          : module === "susu"
            ? await getSusuSession()
            : await getCustomerSession();

    if (!session?.userId) return null;

    // Re-validate against the database (status + tokenVersion) and read the
    // user in ONE query — the session-currency check and the tenant chain
    // need exactly the same row, so a separate isSessionCurrent() round-trip
    // would only re-fetch it.
    if (session.role === "customer") {
      // Customer sessions are validated against the Customer record, not User.
      const customer = await db.customer.findUnique({
        where: { id: session.userId },
        select: {
          id: true,
          status: true,
          tokenVersion: true,
          portalEnabled: true,
          tenantId: true,
          forcePortalPasswordReset: true,
        },
      });
      if (
        !customer ||
        customer.status !== "active" ||
        !customer.portalEnabled ||
        (customer.tokenVersion ?? 0) !== (session.tokenVersion ?? 0) ||
        customer.forcePortalPasswordReset
      ) {
        return null;
      }
      if (!customer.tenantId) return null;
      return await resolveCustomerTenant(customer.tenantId, customer.id);
    }

    const user = await db.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        role: true,
        status: true,
        tokenVersion: true,
        tenantId: true,
        momoEnabled: true,
        susuEnabled: true,
        forcePasswordReset: true,
      },
    });
    if (!user || user.status !== "active") return null;
    if (user.tokenVersion !== (session.tokenVersion ?? 0)) return null;
    // A mandatory password upgrade must be completed before tenant data is
    // reachable, so a session that predates the upgrade flag cannot be used.
    if (user.forcePasswordReset) return null;

    // No tenant assigned => not authorized for any tenant data. Fail closed.
    if (!user.tenantId) return null;

    const tenant = await db.businessTenant.findUnique({
      where: { id: user.tenantId },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        momoEnabled: true,
        susuEnabled: true,
      },
    });
    if (!tenant) return null;
    if (!OPERABLE_STATUSES.has(tenant.status)) return null;

    const entitled = entitledModules(tenant);

    // Module entitlement is enforced from the TENANT record. A user flag alone
    // never grants access to a module the business has not been enrolled for.
    if (requiredModule && !entitled.includes(requiredModule)) return null;

    // Intersect the user's own capability with the tenant's entitlement.
    const userModules: ("momo" | "susu")[] = [];
    if (user.momoEnabled) userModules.push("momo");
    if (user.susuEnabled) userModules.push("susu");
    const effective = entitled.filter((m) => userModules.includes(m));

    // A tenant administrator manages the business, so they hold the union of
    // entitled modules rather than needing per-module worker flags.
    const modules = user.role === "admin" ? entitled : effective;

    return {
      tenantId: tenant.id,
      tenantCode: tenant.code,
      tenantName: tenant.name,
      momoEnabled: tenant.momoEnabled,
      susuEnabled: tenant.susuEnabled,
      userId: user.id,
      role: user.role,
      modules,
    };
  } catch (error) {
    // A database outage or unexpected resolver failure is NOT an invalid
    // session. Returning null here used to send a signed-in administrator to
    // the login page during a transient failure, which looked like a logout.
    // Surface a retryable server error instead; callers must not fall back to
    // unauthenticated data.
    console.error("tenant_context_lookup_failed", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    throw new TenantContextError(
      "Unable to verify workspace access right now. Please try again."
    );
  }
}

/** Build the TenantContext from an already-verified tenant row (customer portal). */
async function resolveCustomerTenant(tenantId: string, customerId: string): Promise<TenantContext | null> {
  const tenant = await db.businessTenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      momoEnabled: true,
      susuEnabled: true,
    },
  });
  if (!tenant || !CUSTOMER_OPERABLE_STATUSES.has(tenant.status)) return null;
  // The customer portal is a Susu feature.
  if (!tenant.susuEnabled) return null;

  return {
    tenantId: tenant.id,
    tenantCode: tenant.code,
    tenantName: tenant.name,
    momoEnabled: tenant.momoEnabled,
    susuEnabled: tenant.susuEnabled,
    userId: customerId,
    role: "customer",
    modules: ["susu"],
  };
}

// ---------------------------------------------------------------------------
// Guards — for pages and server actions
// ---------------------------------------------------------------------------

/** Read the signed module cookie without resolving the tenant chain. */
async function readModuleSession(module: ModuleName) {
  if (module === "admin") return getAdminSession();
  if (module === "momo") return getMomoSession();
  if (module === "susu") return getSusuSession();
  return getCustomerSession();
}

/**
 * Require a tenant context or redirect. Use in server components and actions
 * where a redirect is an acceptable denial.
 *
 * Sessions are cleared only when a session cookie for this module existed but
 * failed validation (stale, suspended tenant, revoked user). An absent cookie —
 * e.g. when an action probes the admin guard before the collector guard — must
 * NOT wipe other modules' sessions.
 */
export async function requireTenantContext(
  module: ModuleName,
  requiredModule?: "momo" | "susu"
): Promise<TenantContext> {
  const ctx = await getTenantContext(module, requiredModule);
  if (!ctx) {
    // Next 16 emits speculative router prefetches as browser-initiated RSC
    // requests. They bypass both page JavaScript and the service worker, so
    // they cannot carry the tab proof. They are not a user navigation: return
    // a data-free 404 so the router discards the prefetch instead of bouncing
    // a live tab to the sign-in page. Real requests still fail closed below.
    let isSpeculativePrefetch = false;
    try {
      const requestHeaders = await headers();
      isSpeculativePrefetch = requestHeaders.get("next-router-prefetch") === "1";
    } catch {
      // Server actions and unit tests may call this outside a request scope.
      // Real request handling always has one; absence means "not a prefetch".
    }
    if (isSpeculativePrefetch) notFound();

    // A signed-in person whose tenant is suspended, whose module is not
    // entitled, or whose role cannot open this workspace is not an expired
    // login. Keep the session and explain the denial instead of bouncing to
    // the sign-in form, which looks like a logout and invites retry loops.
    const session = await readModuleSession(module);
    if (session && (await isSessionCurrent(session))) {
      // A suspended or archived business is a workspace-availability problem,
      // which the login page explains. A live business that simply lacks this
      // module is a feature denial and keeps its session.
      const tenant = session.tenantId
        ? await db.businessTenant.findUnique({
            where: { id: session.tenantId },
            select: { status: true },
          })
        : null;
      const businessOpen =
        tenant?.status === "ACTIVE" || tenant?.status === "PENDING_PAYMENT";
      if (businessOpen) {
        redirect(
          `/unauthorized?reason=${requiredModule ? "feature_unavailable" : "role_denied"}`
        );
      }
    }

    // Never clear another tab's session. The server-side record for this tab
    // is either absent, expired or revoked; the login page will establish a
    // fresh one without touching other tabs. Administrators must return to
    // the private administrator login, never the shared staff login.
    const loginPath =
      module === "admin"
        ? "/admin/login"
        : module === "customer"
          ? "/login?role=customer"
          : "/login";
    redirect(`${loginPath}${loginPath.includes("?") ? "&" : "?"}reason=tenant_unavailable`);
  }
  return ctx;
}

/**
 * Paid-operations gate.
 *
 * A package that is pending, expired, failed, cancelled, refunded or suspended
 * must block money operations; an active or grace-period package, an
 * owner-designated demonstration workspace, or an explicitly authorised
 * account-scoped test entitlement permits them. There is no grandfathering: a
 * business with no subscription rows is blocked exactly like a newly
 * provisioned business in PENDING_PAYMENT.
 *
 * `userId` is the account resolved from the verified session by the caller. It
 * is optional only so read-only call sites that predate the account exception
 * keep working; it is never read from a request body.
 *
 * The redirect carries the safe state so Billing & Plan can explain what is
 * wrong instead of presenting the restriction as a lost session.
 */
export async function enforcePaidOperations(
  tenantId: string,
  target = "/admin/billing?payment=required",
  userId?: string | null
): Promise<void> {
  const access = userId
    ? await resolveActorSubscriptionAccess(tenantId, userId)
    : await resolveSubscriptionAccess(tenantId);
  if (access.operable) return;

  const separator = target.includes("?") ? "&" : "?";
  redirect(`${target}${separator}state=${encodeURIComponent(access.reason)}`);
}

/** Require a tenant ADMINISTRATOR context (the business's own admin). */
export async function requireTenantAdmin(): Promise<TenantContext> {
  const ctx = await requireTenantContext("admin");
  if (ctx.role !== "admin") redirect("/unauthorized");
  return ctx;
}

/**
 * Require a tenant ADMINISTRATOR whose subscription (or owner-designated
 * demonstration exemption) permits money operations. Used by the operational
 * surfaces that previously authenticated without a subscription check. Billing
 * & Plan, sign-in and account-security routes deliberately do not use this
 * gate: an unpaid administrator must still be able to purchase a package.
 */
export async function requireTenantAdminWithSubscription(): Promise<TenantContext> {
  const ctx = await requireTenantAdmin();
  await enforcePaidOperations(ctx.tenantId, undefined, ctx.userId);
  return ctx;
}

/** Require a tenant admin WITH the MoMo module entitled. */
export async function requireTenantAdminMomo(): Promise<TenantContext> {
  const ctx = await requireTenantContext("admin", "momo");
  if (ctx.role !== "admin") redirect("/unauthorized");
  await enforcePaidOperations(ctx.tenantId, undefined, ctx.userId);
  return ctx;
}

/**
 * Read-only MoMo guard for historical viewing after a trial ends.
 *
 * Preserves authentication, role, module entitlement and tenant scope. It
 * permits only an operable package or the explicit `trial_expired` read-only
 * state; every other blocked state still redirects to Billing. It must never
 * be used by a write action.
 */
export async function requireTenantAdminMomoReadOnly(): Promise<TenantContext> {
  const ctx = await requireTenantContext("admin", "momo");
  if (ctx.role !== "admin") redirect("/unauthorized");
  const access = await resolveActorSubscriptionAccess(ctx.tenantId, ctx.userId);
  if (access.operable || access.reason === "trial_expired") return ctx;
  redirect(`/admin/billing?payment=required&state=${encodeURIComponent(access.reason)}`);
}

/** Require a tenant admin WITH the Susu module entitled. */
export async function requireTenantAdminSusu(): Promise<TenantContext> {
  const ctx = await requireTenantContext("admin", "susu");
  if (ctx.role !== "admin") redirect("/unauthorized");
  await enforcePaidOperations(ctx.tenantId, undefined, ctx.userId);
  return ctx;
}

/** Require a MoMo worker context. */
export async function requireTenantWorker(): Promise<TenantContext> {
  const ctx = await requireTenantContext("momo", "momo");
  if (!ctx.modules.includes("momo")) redirect("/unauthorized");
  await enforcePaidOperations(ctx.tenantId, "/unauthorized?reason=payment_required", ctx.userId);
  return ctx;
}

/** Require a Susu collector context. */
export async function requireTenantCollector(): Promise<TenantContext> {
  const ctx = await requireTenantContext("susu", "susu");
  if (!ctx.modules.includes("susu")) redirect("/unauthorized");
  await enforcePaidOperations(ctx.tenantId, "/unauthorized?reason=payment_required", ctx.userId);
  return ctx;
}

/** Require a customer-portal context. */
export async function requireTenantCustomer(): Promise<TenantContext> {
  const ctx = await getTenantContext("customer", "susu");
  if (!ctx) {
    redirect("/login?role=customer&reason=tenant_unavailable");
  }
  return ctx;
}

/** Non-redirecting variant for API routes: returns null instead of redirecting. */
export async function getApiTenantContext(
  module: ModuleName,
  requiredModule?: "momo" | "susu"
): Promise<TenantContext | null> {
  return getTenantContext(module, requiredModule);
}

// ---------------------------------------------------------------------------
// Cross-tenant reference guards
// ---------------------------------------------------------------------------

/**
 * Verify that a referenced entity belongs to the authorized tenant.
 *
 * This is the mechanism that defeats cross-tenant ID substitution: a tenant A
 * administrator submitting tenant B's customer id gets `null` here, and the
 * caller must abort. Every mutation that accepts an entity id from the client
 * routes that id through one of these checks before using it.
 */
export async function assertTenantEntity<
  K extends keyof typeof TENANT_SCOPED_MODELS
>(
  model: K,
  id: string,
  ctx: TenantContext
): Promise<boolean> {
  if (!id) return false;
  try {
    const delegate = db[TENANT_SCOPED_MODELS[model] as keyof typeof db] as {
      findFirst: (args: unknown) => Promise<unknown>;
    };
    const found = await delegate.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { id: true },
    });
    return Boolean(found);
  } catch {
    return false;
  }
}

/** Prisma delegate names for every tenant-scoped model. */
export const TENANT_SCOPED_MODELS = {
  user: "user",
  location: "location",
  dailyAccount: "dailyAccount",
  momoTransaction: "momoTransaction",
  branchAssetBalance: "branchAssetBalance",
  branchTransfer: "branchTransfer",
  expense: "expense",
  customer: "customer",
  susuAccount: "susuAccount",
  susuCycle: "susuCycle",
  contribution: "contribution",
  contributionAllocation: "contributionAllocation",
  withdrawal: "withdrawal",
  commission: "commission",
  cardFee: "cardFee",
  collector: "collector",
  collectorCustomerAssignment: "collectorCustomerAssignment",
  collectorRemittance: "collectorRemittance",
  deviceEnrollment: "deviceEnrollment",
  offlineTransaction: "offlineTransaction",
  auditLog: "auditLog",
  passwordResetToken: "passwordResetToken",
} as const;

export type TenantScopedModel = keyof typeof TENANT_SCOPED_MODELS;

/**
 * Verify several references at once. Returns the name of the first reference
 * that fails, or null when all belong to the authorized tenant.
 */
export async function assertAllTenantEntities(
  refs: { model: TenantScopedModel; id: string | null | undefined }[],
  ctx: TenantContext
): Promise<string | null> {
  for (const ref of refs) {
    if (ref.id == null) continue;
    const ok = await assertTenantEntity(ref.model, ref.id, ctx);
    if (!ok) return ref.model;
  }
  return null;
}

/** Standard denial payload for server actions. */
export function tenantDenied<T extends { success: boolean; error?: string }>(
  response: T,
  message = "You do not have access to this record."
): T {
  return { ...response, success: false, error: message };
}
